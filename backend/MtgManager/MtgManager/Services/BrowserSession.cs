namespace MtgManager.Services;

// Hosted frontend and API are on separate sites. Partition the secure cookie by frontend site.
public static class BrowserSession
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromHours(1);
    public static bool Requested(HttpRequest request) => request.Headers["X-MTG-Session"] == "browser";
    public static string Name(IWebHostEnvironment env) => env.IsDevelopment() ? "mtg-session-dev" : "__Host-mtg-session";

    public static CookieOptions Options(IWebHostEnvironment env)
    {
        var options = new CookieOptions {
            HttpOnly = true, Secure = !env.IsDevelopment(), Path = "/", MaxAge = Lifetime,
            SameSite = env.IsDevelopment() ? SameSiteMode.Lax : SameSiteMode.None
        };
        if (!env.IsDevelopment()) options.Extensions.Add("Partitioned");
        return options;
    }
}
