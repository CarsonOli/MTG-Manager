using System.Security.Claims;
using System.Security.Cryptography;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using System.Text;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.IdentityModel.Tokens;
using MtgManager.Data;
using MtgManager.Services;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllers();
builder.Services.AddOpenApi();

builder.Services.AddSingleton<DbConnectionFactory>();
builder.Services.AddScoped<JwtTokenService>();
builder.Services.AddScoped<CurrentUserService>();
builder.Services.AddHttpClient<ScryfallCommanderService>(client =>
{
    // Scryfall asks API clients to identify themselves and request JSON explicitly.
    client.BaseAddress = new Uri("https://api.scryfall.com");
    client.DefaultRequestHeaders.UserAgent.ParseAdd("MTG-Manager/1.0");
    client.DefaultRequestHeaders.Accept.ParseAdd("application/json");
});

builder.Services.AddHttpClient<CardScanService>(client =>
{
    client.BaseAddress = new Uri("https://api.openai.com/v1/");
    client.Timeout = TimeSpan.FromMinutes(2);
});
// Only photo recognition consumes paid provider requests. Partition its budget by signed-in user.
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    // Use the trusted connection address, never an arbitrary client-supplied forwarding header.
    foreach (var (policy, limit) in new[] { ("login", 20), ("registration", 5) })
    {
        options.AddPolicy(policy, context => RateLimitPartition.GetFixedWindowLimiter(
            context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new FixedWindowRateLimiterOptions { PermitLimit = limit, Window = TimeSpan.FromMinutes(10) }));
    }
    options.AddPolicy("photo-scans", context => RateLimitPartition.GetFixedWindowLimiter(
        context.User.FindFirstValue(ClaimTypes.NameIdentifier) ?? "anonymous",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 30, Window = TimeSpan.FromHours(1) }));
});

var allowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>()
    ?? Array.Empty<string>();
if (allowedOrigins.Length == 0 && builder.Environment.IsDevelopment())
    allowedOrigins = ["http://localhost:5173", "http://127.0.0.1:5173"];
if (allowedOrigins.Length == 0 || allowedOrigins.Any(origin =>
    !Uri.TryCreate(origin, UriKind.Absolute, out var uri) || origin != uri.GetLeftPart(UriPartial.Authority) ||
    (uri.Scheme != "https" && !(builder.Environment.IsDevelopment() && uri.IsLoopback && uri.Scheme == "http"))))
    throw new InvalidOperationException("Configure exact frontend origins in Cors:AllowedOrigins.");

builder.Services.AddCors(options => options.AddPolicy("Frontend", policy =>
    policy.WithOrigins(allowedOrigins).AllowCredentials().AllowAnyHeader().AllowAnyMethod()));

var jwtSecret = builder.Configuration["Jwt:Secret"];
// Reject the historical public example even if it was copied into private hosting settings.
if (string.IsNullOrWhiteSpace(jwtSecret) || Encoding.UTF8.GetByteCount(jwtSecret) < 32 ||
    Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(jwtSecret))) ==
        "17bb80274634bfa5fabec9a0cf3dbeab668397719027ba750b98f51ae3d21ffd")
    throw new InvalidOperationException("Set Jwt:Secret to a private random signing key of at least 32 bytes.");
if (string.IsNullOrWhiteSpace(builder.Configuration.GetConnectionString("DefaultConnection")))
    throw new InvalidOperationException("Set ConnectionStrings:DefaultConnection on the API service.");
if (builder.Configuration.GetValue("OpenAI:DailyScanLimit", 60) < 0)
    throw new InvalidOperationException("OpenAI:DailyScanLimit must be nonnegative.");
var jwtIssuer = builder.Configuration["Jwt:Issuer"]
    ?? throw new InvalidOperationException("Jwt:Issuer is missing from configuration.");
var jwtAudience = builder.Configuration["Jwt:Audience"]
    ?? throw new InvalidOperationException("Jwt:Audience is missing from configuration.");

builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        // Browser sessions require a custom header. Untrusted origins cannot pass its CORS preflight.
        options.Events = new JwtBearerEvents { OnMessageReceived = context =>
        {
            if (BrowserSession.Requested(context.Request) && !context.Request.Headers.ContainsKey("Authorization"))
                context.Token = context.Request.Cookies[BrowserSession.Name(builder.Environment)];
            return Task.CompletedTask;
        } };
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ClockSkew = TimeSpan.FromSeconds(30),
            ValidAlgorithms = [SecurityAlgorithms.HmacSha256],
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateIssuerSigningKey = true,
            ValidateLifetime = true,
            ValidIssuer = jwtIssuer,
            ValidAudience = jwtAudience,
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtSecret))
        };
    });

builder.Services.AddAuthorization();

var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
}

// Trust proxy forwarding headers (Render terminates TLS before forwarding traffic to the container).
app.UseForwardedHeaders(new ForwardedHeadersOptions
{
    ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto
});
if (app.Environment.IsDevelopment())
{
    app.UseHttpsRedirection();
}
app.UseCors("Frontend");
app.Use(async (context, next) =>
{
    // Reject browser-session requests from unapproved origins, including session creation and logout.
    if (BrowserSession.Requested(context.Request) && context.Request.Headers.TryGetValue("Origin", out var origin) &&
        !allowedOrigins.Contains(origin.ToString(), StringComparer.Ordinal))
    {
        context.Response.StatusCode = StatusCodes.Status403Forbidden;
        return;
    }
    if (context.Request.Path.StartsWithSegments("/api"))
        context.Response.Headers.CacheControl = "no-store";
    await next();
});
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();

// Lightweight root endpoint so deployments can be checked without guessing controller routes.
app.MapGet("/", () => Results.Ok(new { service = "MtgManager API", status = "ok" }));
// Health endpoint for uptime checks and quick diagnostics in hosting dashboards.
app.MapGet("/health", () => Results.Ok(new { status = "healthy" }));

app.MapControllers();

app.Run();
