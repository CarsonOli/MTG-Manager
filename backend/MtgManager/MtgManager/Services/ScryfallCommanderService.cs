using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Serialization;

namespace MtgManager.Services;

// Validates commander names against Scryfall so deck records use canonical card names.
public class ScryfallCommanderService
{
    private static readonly string[] ColorOrder = ["W", "U", "B", "R", "G"];
    private readonly HttpClient httpClient;

    public ScryfallCommanderService(HttpClient httpClient)
    {
        this.httpClient = httpClient;
    }

    public async Task<ScryfallCommanderResult> GetCommanderAsync(string commanderName, CancellationToken cancellationToken, bool background = false)
    {
        var trimmedName = commanderName.Trim();
        if (string.IsNullOrWhiteSpace(trimmedName))
        {
            return ScryfallCommanderResult.Invalid("Commander is required.");
        }

        try
        {
            var requestUri = $"/cards/named?exact={Uri.EscapeDataString(trimmedName)}";
            using var response = await httpClient.GetAsync(requestUri, cancellationToken);

            if (response.StatusCode == HttpStatusCode.NotFound)
            {
                return ScryfallCommanderResult.Invalid("Select a commander from the Scryfall results.");
            }

            if (!response.IsSuccessStatusCode)
            {
                return ScryfallCommanderResult.Invalid("Unable to verify that commander with Scryfall right now.");
            }

            var card = await response.Content.ReadFromJsonAsync<ScryfallCardResponse>(
                cancellationToken: cancellationToken);
            if (card is null)
            {
                return ScryfallCommanderResult.Invalid("Unable to verify that commander with Scryfall right now.");
            }

            if (!IsEligibleCommandZoneCard(card, background))
            {
                return ScryfallCommanderResult.Invalid(background
                    ? "Select a Commander-legal Background card."
                    : "Select a Commander-legal legendary creature, eligible Vehicle or Spacecraft, or card that says it can be your commander.");
            }

            return ScryfallCommanderResult.Valid(card.Name, GetColorIdentityCode(card.ColorIdentity), card.TypeLine, card.OracleText, card.Keywords);
        }
        catch (HttpRequestException)
        {
            return ScryfallCommanderResult.Invalid("Unable to verify that commander with Scryfall right now.");
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return ScryfallCommanderResult.Invalid("Unable to verify that commander with Scryfall right now.");
        }
    }

    public async Task<ScryfallCommanderResult> GetCompanionAsync(string cardName, CancellationToken cancellationToken)
    {
        var result = await GetNamedCardAsync(cardName, cancellationToken);
        if (result.Card is null) return ScryfallCommanderResult.Invalid(result.Error ?? "Select a card with the companion ability.");
        if (!result.Card.Keywords.Contains("Companion", StringComparer.OrdinalIgnoreCase)
            || !string.Equals(result.Card.Legalities.Commander, "legal", StringComparison.OrdinalIgnoreCase))
            return ScryfallCommanderResult.Invalid("Select a Commander-legal card with the companion ability.");
        return ScryfallCommanderResult.Valid(result.Card.Name, GetColorIdentityCode(result.Card.ColorIdentity), result.Card.TypeLine, result.Card.OracleText, result.Card.Keywords);
    }

    private async Task<(ScryfallCardResponse? Card, string? Error)> GetNamedCardAsync(string cardName, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(cardName)) return (null, "Card name is required.");
        try
        {
            using var response = await httpClient.GetAsync($"/cards/named?exact={Uri.EscapeDataString(cardName.Trim())}", cancellationToken);
            if (!response.IsSuccessStatusCode) return (null, "Unable to verify the selected card with Scryfall right now.");
            var card = await response.Content.ReadFromJsonAsync<ScryfallCardResponse>(cancellationToken: cancellationToken);
            return card is null ? (null, "Unable to verify the selected card with Scryfall right now.") : (card, null);
        }
        catch (HttpRequestException) { return (null, "Unable to verify the selected card with Scryfall right now."); }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        { return (null, "Unable to verify the selected card with Scryfall right now."); }
    }

    // Covers the current card-based commander exceptions while leaving pair selection explicit.
    private static bool IsEligibleCommandZoneCard(ScryfallCardResponse card, bool background)
    {
        if (!string.Equals(card.Legalities.Commander, "legal", StringComparison.OrdinalIgnoreCase)) return false;
        if (background) return card.TypeLine.Contains("Background", StringComparison.OrdinalIgnoreCase);

        var legendary = card.TypeLine.Contains("Legendary", StringComparison.OrdinalIgnoreCase);
        var creature = card.TypeLine.Contains("Creature", StringComparison.OrdinalIgnoreCase);
        var vehicleOrSpacecraft = card.TypeLine.Contains("Vehicle", StringComparison.OrdinalIgnoreCase)
            || card.TypeLine.Contains("Spacecraft", StringComparison.OrdinalIgnoreCase);
        var printedStats = !string.IsNullOrWhiteSpace(card.Power) && !string.IsNullOrWhiteSpace(card.Toughness);
        var explicitlyCommander = card.OracleText.Contains("can be your commander", StringComparison.OrdinalIgnoreCase);
        return legendary && creature || legendary && vehicleOrSpacecraft && printedStats || explicitlyCommander;
    }

    private static string GetColorIdentityCode(IReadOnlyCollection<string> colorIdentity)
    {
        var code = string.Concat(ColorOrder.Where(colorIdentity.Contains));
        return string.IsNullOrWhiteSpace(code) ? "C" : code;
    }
}

public class ScryfallCommanderResult
{
    private ScryfallCommanderResult(bool isValid, string? name, string? colorIdentityCode, string? typeLine,
        string oracleText, List<string> keywords, string? errorMessage)
    {
        IsValid = isValid;
        Name = name;
        ColorIdentityCode = colorIdentityCode;
        TypeLine = typeLine ?? string.Empty;
        OracleText = oracleText;
        Keywords = keywords;
        ErrorMessage = errorMessage;
    }

    public bool IsValid { get; }
    public string? Name { get; }
    public string? ColorIdentityCode { get; }
    public string TypeLine { get; }
    public string OracleText { get; }
    public List<string> Keywords { get; }
    public string? ErrorMessage { get; }

    public static ScryfallCommanderResult Valid(string name, string colorIdentityCode, string typeLine = "", string oracleText = "", List<string>? keywords = null)
    {
        return new ScryfallCommanderResult(true, name, colorIdentityCode, typeLine, oracleText, keywords ?? [], null);
    }

    public static ScryfallCommanderResult Invalid(string errorMessage)
    {
        return new ScryfallCommanderResult(false, null, null, null, string.Empty, [], errorMessage);
    }
}

public class ScryfallCardResponse
{
    public string Name { get; set; } = string.Empty;

    [JsonPropertyName("type_line")]
    public string TypeLine { get; set; } = string.Empty;

    [JsonPropertyName("color_identity")]
    public List<string> ColorIdentity { get; set; } = [];

    [JsonPropertyName("oracle_text")]
    public string OracleText { get; set; } = string.Empty;

    public List<string> Keywords { get; set; } = [];

    public string? Power { get; set; }
    public string? Toughness { get; set; }

    public ScryfallLegalities Legalities { get; set; } = new();
}

public class ScryfallLegalities
{
    public string Commander { get; set; } = string.Empty;
}
