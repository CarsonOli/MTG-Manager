using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MtgManager.Data;
using MtgManager.Dtos;
using MtgManager.Models;
using MtgManager.Services;
using Npgsql;
using NpgsqlTypes;

namespace MtgManager.Controllers;

[ApiController]
[Authorize]
[Route("api/[controller]")]
public class DecksController : ControllerBase
{
    private static readonly char[] ColorOrder = ['W', 'U', 'B', 'R', 'G'];
    private readonly DbConnectionFactory connectionFactory;
    private readonly ScryfallCommanderService scryfallCommanderService;

    public DecksController(DbConnectionFactory connectionFactory, ScryfallCommanderService scryfallCommanderService)
    {
        this.connectionFactory = connectionFactory;
        this.scryfallCommanderService = scryfallCommanderService;
    }

    [HttpGet]
    public async Task<ActionResult<List<DeckRecord>>> GetDecks()
    {
        var userId = GetUserId();
        if (userId is null)
        {
            return Unauthorized();
        }

        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync();

        // Returns deck rows enriched with lookup names for UI display.
        const string sql = @"
            SELECT d.deck_id, d.user_id, d.color_identity_id, ci.code, ci.name,
                   d.archetype_id, a.name, d.deck_name, d.commander, d.bracket,
                   d.wins, d.losses, d.description, d.created_at, d.updated_at,
                   COALESCE((SELECT SUM(c.quantity) FROM mtg_private.collection_cards c
                             WHERE c.deck_id = d.deck_id AND c.user_id = d.user_id), 0)::int,
                   d.command_zone_cards::text, d.companion
            FROM decks d
            JOIN color_identities ci ON ci.color_identity_id = d.color_identity_id
            LEFT JOIN archetypes a ON a.archetype_id = d.archetype_id
            WHERE d.user_id = @userId
            ORDER BY d.updated_at DESC;";

        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("userId", userId.Value);

        await using var reader = await command.ExecuteReaderAsync();
        var results = new List<DeckRecord>();
        while (await reader.ReadAsync())
        {
            results.Add(MapDeck(reader));
        }

        return Ok(results);
    }

    [HttpPost]
    public async Task<ActionResult<DeckRecord>> CreateDeck(DeckUpsertRequest request)
    {
        var userId = GetUserId();
        if (userId is null)
        {
            return Unauthorized();
        }

        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync();

        var validationError = await ValidateLookupIds(connection, request.ColorIdentityId, request.ArchetypeId);
        if (validationError is not null)
        {
            return BadRequest(validationError);
        }

        var selections = request.CommandZoneCards.Count == 0
            ? new List<CommandZoneCardRequest> { new() { Name = request.Commander, Role = "commander" } }
            : request.CommandZoneCards;
        var verified = await VerifyCommandZoneCards(selections);
        if (verified.Error is not null)
        {
            return BadRequest(verified.Error);
        }

        var colorValidationError = await ValidateCommanderColorIdentity(
            connection,
            request.ColorIdentityId,
            verified.ColorIdentityCode);
        if (colorValidationError is not null)
        {
            return BadRequest(colorValidationError);
        }
        var companion = await VerifyCompanion(request.Companion);
        if (companion.Error is not null) return BadRequest(companion.Error);
        if (companion.Name is not null && verified.Cards.Any(card => string.Equals(card.Name, companion.Name, StringComparison.OrdinalIgnoreCase)))
            return BadRequest("A command-zone card cannot also be the deck's Companion.");

        const string insertSql = @"
            INSERT INTO decks (user_id, color_identity_id, archetype_id, deck_name, commander, command_zone_cards, companion, bracket, wins, losses, description)
            VALUES (@userId, @colorIdentityId, @archetypeId, @deckName, @commander, @commandZoneCards, @companion, @bracket, @wins, @losses, @description)
            RETURNING deck_id;";

        await using var insertCommand = new NpgsqlCommand(insertSql, connection);
        AddDeckParameters(insertCommand, request, userId.Value, verified.Cards, companion.Name);

        long deckId;
        try
        {
            deckId = (long)(await insertCommand.ExecuteScalarAsync() ?? 0L);
        }
        catch (PostgresException ex) when (ex.SqlState == "23505")
        {
            return Conflict("A deck with this name already exists for your account.");
        }

        var deck = await GetDeckById(connection, deckId, userId.Value);
        return CreatedAtAction(nameof(GetDeck), new { deckId }, deck);
    }

    [HttpGet("{deckId:long}")]
    public async Task<ActionResult<DeckRecord>> GetDeck(long deckId)
    {
        var userId = GetUserId();
        if (userId is null)
        {
            return Unauthorized();
        }

        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync();

        var deck = await GetDeckById(connection, deckId, userId.Value);
        return deck is null ? NotFound() : Ok(deck);
    }

    [HttpPut("{deckId:long}")]
    public async Task<ActionResult<DeckRecord>> UpdateDeck(long deckId, DeckUpsertRequest request)
    {
        var userId = GetUserId();
        if (userId is null)
        {
            return Unauthorized();
        }

        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync();

        var existingDeck = await GetDeckById(connection, deckId, userId.Value);
        if (existingDeck is null)
        {
            return NotFound();
        }

        var validationError = await ValidateLookupIds(connection, request.ColorIdentityId, request.ArchetypeId);
        if (validationError is not null)
        {
            return BadRequest(validationError);
        }

        var selections = request.CommandZoneCards.Count == 0
            ? new List<CommandZoneCardRequest> { new() { Name = request.Commander, Role = "commander" } }
            : request.CommandZoneCards;
        var verified = await VerifyCommandZoneCards(selections);
        if (verified.Error is not null) return BadRequest(verified.Error);

        var colorValidationError = await ValidateCommanderColorIdentity(connection, request.ColorIdentityId, verified.ColorIdentityCode);
        if (colorValidationError is not null)
        {
            return BadRequest(colorValidationError);
        }
        var companion = await VerifyCompanion(request.Companion);
        if (companion.Error is not null) return BadRequest(companion.Error);
        if (companion.Name is not null && verified.Cards.Any(card => string.Equals(card.Name, companion.Name, StringComparison.OrdinalIgnoreCase)))
            return BadRequest("A command-zone card cannot also be the deck's Companion.");

        const string updateSql = @"
            UPDATE decks
            SET color_identity_id = @colorIdentityId,
                archetype_id = @archetypeId,
                deck_name = @deckName,
                commander = @commander,
                command_zone_cards = @commandZoneCards,
                companion = @companion,
                bracket = @bracket,
                wins = @wins,
                losses = @losses,
                description = @description,
                updated_at = NOW()
            WHERE deck_id = @deckId AND user_id = @userId;";

        await using var updateCommand = new NpgsqlCommand(updateSql, connection);
        AddDeckParameters(updateCommand, request, userId.Value, verified.Cards, companion.Name);
        updateCommand.Parameters.AddWithValue("deckId", deckId);

        try
        {
            await updateCommand.ExecuteNonQueryAsync();
        }
        catch (PostgresException ex) when (ex.SqlState == "23505")
        {
            return Conflict("A deck with this name already exists for your account.");
        }

        var updatedDeck = await GetDeckById(connection, deckId, userId.Value);
        return Ok(updatedDeck);
    }

    [HttpDelete("{deckId:long}")]
    public async Task<IActionResult> DeleteDeck(long deckId)
    {
        var userId = GetUserId();
        if (userId is null)
        {
            return Unauthorized();
        }

        await using var connection = connectionFactory.CreateConnection();
        await connection.OpenAsync();

        const string sql = "DELETE FROM decks WHERE deck_id = @deckId AND user_id = @userId;";
        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("deckId", deckId);
        command.Parameters.AddWithValue("userId", userId.Value);
        var rowsAffected = await command.ExecuteNonQueryAsync();

        return rowsAffected == 0 ? NotFound() : NoContent();
    }

    private long? GetUserId()
    {
        var userIdValue = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirstValue("sub");
        return long.TryParse(userIdValue, out var userId) ? userId : null;
    }

    private static void AddDeckParameters(NpgsqlCommand command, DeckUpsertRequest request, long userId, List<CommandZoneCardRecord> cards, string? companion)
    {
        command.Parameters.AddWithValue("userId", userId);
        command.Parameters.AddWithValue("colorIdentityId", request.ColorIdentityId);
        command.Parameters.AddWithValue("archetypeId", request.ArchetypeId is null ? DBNull.Value : request.ArchetypeId.Value);
        command.Parameters.AddWithValue("deckName", request.DeckName.Trim());
        var primaryCommander = cards.First(card => card.Role == "commander").Name;
        command.Parameters.AddWithValue("commander", primaryCommander);
        command.Parameters.AddWithValue("commandZoneCards", NpgsqlDbType.Jsonb, JsonSerializer.Serialize(cards));
        command.Parameters.AddWithValue("companion", (object?)companion ?? DBNull.Value);
        command.Parameters.AddWithValue("bracket", request.Bracket);
        command.Parameters.AddWithValue("wins", request.Wins);
        command.Parameters.AddWithValue("losses", request.Losses);
        command.Parameters.AddWithValue("description", string.IsNullOrWhiteSpace(request.Description) ? DBNull.Value : request.Description.Trim());
    }

    // Resolves selected cards on the server and combines their color identities before saving.
    private async Task<(List<CommandZoneCardRecord> Cards, string ColorIdentityCode, string? Error)> VerifyCommandZoneCards(
        List<CommandZoneCardRequest> selections)
    {
        if (selections.Count is < 1 or > 2) return ([], string.Empty, "Choose one or two command-zone cards.");
        if (selections.Count(card => card.Role == "background") > 1
            || selections.Count(card => card.Role == "commander") < 1)
            return ([], string.Empty, "Choose a commander and at most one Background.");
        if (selections.Any(card => card.Role == "background") && selections.Count != 2)
            return ([], string.Empty, "A Background must be selected with its commander.");
        if (selections.Select(card => card.Name.Trim()).Distinct(StringComparer.OrdinalIgnoreCase).Count() != selections.Count)
            return ([], string.Empty, "A card cannot fill two command-zone roles.");

        var cards = new List<CommandZoneCardRecord>();
        var resolved = new List<(CommandZoneCardRequest Selection, ScryfallCommanderResult Card)>();
        var colors = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var selection in selections)
        {
            var verified = await scryfallCommanderService.GetCommanderAsync(
                selection.Name, HttpContext.RequestAborted, selection.Role == "background");
            if (!verified.IsValid)
                return ([], string.Empty, verified.ErrorMessage);
            cards.Add(new CommandZoneCardRecord { Name = verified.Name!, Role = selection.Role });
            resolved.Add((selection, verified));
            // Re-fetching these color values would waste a lookup, so the lookup result includes the normalized set.
            foreach (var color in (verified.ColorIdentityCode ?? "C").Where(char.IsLetter))
                if (color != 'C') colors.Add(color.ToString());
        }
        if (resolved.Count == 2)
        {
            var commander = resolved.Single(card => card.Selection.Role == "commander").Card;
            if (resolved.Any(card => card.Selection.Role == "background"))
            {
                var second = resolved.Single(card => card.Selection.Role == "background").Card;
                if (!commander.OracleText.Contains("choose a Background", StringComparison.OrdinalIgnoreCase))
                    return ([], string.Empty, "This commander does not allow a Background.");
            }
            else if (!CanPairCommanders(commander, resolved.Single(card => card.Selection.Role == "commander" && card.Card != commander).Card))
            {
                return ([], string.Empty, "These cards do not have a recognized Commander pairing ability.");
            }
        }
        var code = string.Concat(ColorOrder.Where(color => colors.Contains(color.ToString())));
        return (cards, string.IsNullOrEmpty(code) ? "C" : code, null);
    }

    // Supports the established two-commander pairing mechanics and named Partner pairs.
    private static bool CanPairCommanders(ScryfallCommanderResult first, ScryfallCommanderResult second)
    {
        bool Has(ScryfallCommanderResult card, string keyword) =>
            card.Keywords.Contains(keyword, StringComparer.OrdinalIgnoreCase);
        var partnerWith = (ScryfallCommanderResult card, string name) =>
            card.OracleText.Contains($"Partner with {name}", StringComparison.OrdinalIgnoreCase);
        var partners = Has(first, "Partner") && Has(second, "Partner");
        var friends = Has(first, "Friends forever") && Has(second, "Friends forever");
        var namedPartner = partnerWith(first, second.Name ?? "") || partnerWith(second, first.Name ?? "");
        var doctorsCompanion = (Has(first, "Doctor's companion") && second.TypeLine.Contains("Time Lord", StringComparison.OrdinalIgnoreCase)
                && second.TypeLine.Contains("Doctor", StringComparison.OrdinalIgnoreCase))
            || (Has(second, "Doctor's companion") && first.TypeLine.Contains("Time Lord", StringComparison.OrdinalIgnoreCase)
                && first.TypeLine.Contains("Doctor", StringComparison.OrdinalIgnoreCase));
        return partners || friends || namedPartner || doctorsCompanion;
    }

    private async Task<(string? Name, string? Error)> VerifyCompanion(string? name)
    {
        if (string.IsNullOrWhiteSpace(name)) return (null, null);
        var result = await scryfallCommanderService.GetCompanionAsync(name, HttpContext.RequestAborted);
        return result.IsValid ? (result.Name, null) : (null, result.ErrorMessage);
    }

    // Verifies foreign keys before insert/update so errors are user-friendly.
    private static async Task<string?> ValidateLookupIds(NpgsqlConnection connection, short colorIdentityId, long? archetypeId)
    {
        const string colorSql = "SELECT COUNT(*) FROM color_identities WHERE color_identity_id = @colorIdentityId;";
        await using (var colorCommand = new NpgsqlCommand(colorSql, connection))
        {
            colorCommand.Parameters.AddWithValue("colorIdentityId", colorIdentityId);
            var colorExists = (long)(await colorCommand.ExecuteScalarAsync() ?? 0L) > 0;
            if (!colorExists)
            {
                return "Selected color identity does not exist.";
            }
        }

        if (archetypeId is null)
        {
            return null;
        }

        const string archetypeSql = "SELECT COUNT(*) FROM archetypes WHERE archetype_id = @archetypeId;";
        await using var archetypeCommand = new NpgsqlCommand(archetypeSql, connection);
        archetypeCommand.Parameters.AddWithValue("archetypeId", archetypeId.Value);
        var archetypeExists = (long)(await archetypeCommand.ExecuteScalarAsync() ?? 0L) > 0;

        return archetypeExists ? null : "Selected archetype does not exist.";
    }

    // Keeps stored color identity in sync with the selected Scryfall commander.
    // Scryfall and the local lookup table can order the same colors differently, so compare color sets.
    private static async Task<string?> ValidateCommanderColorIdentity(
        NpgsqlConnection connection,
        short colorIdentityId,
        string expectedColorIdentityCode)
    {
        const string sql = "SELECT code FROM color_identities WHERE color_identity_id = @colorIdentityId;";
        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("colorIdentityId", colorIdentityId);

        var selectedColorIdentityCode = await command.ExecuteScalarAsync() as string;
        if (selectedColorIdentityCode is null)
        {
            return "Selected color identity does not exist.";
        }

        var selectedNormalizedCode = NormalizeColorIdentityCode(selectedColorIdentityCode);
        var expectedNormalizedCode = NormalizeColorIdentityCode(expectedColorIdentityCode);
        if (string.Equals(selectedNormalizedCode, expectedNormalizedCode, StringComparison.Ordinal))
        {
            return null;
        }

        var expectedDisplayCode = await GetDisplayColorIdentityCode(connection, expectedNormalizedCode)
            ?? expectedColorIdentityCode;

        return $"Selected color identity must match the commander ({expectedDisplayCode}).";
    }

    private static string NormalizeColorIdentityCode(string colorIdentityCode)
    {
        var uppercaseCode = colorIdentityCode.ToUpperInvariant();
        var normalizedCode = string.Concat(ColorOrder.Where(color => uppercaseCode.Contains(color)));

        return string.IsNullOrWhiteSpace(normalizedCode) ? "C" : normalizedCode;
    }

    // Uses the database's display code in validation errors, such as BGU for Sultai instead of UBG.
    private static async Task<string?> GetDisplayColorIdentityCode(NpgsqlConnection connection, string normalizedColorIdentityCode)
    {
        const string sql = @"
            SELECT code
            FROM color_identities
            WHERE white = @white
              AND blue = @blue
              AND black = @black
              AND red = @red
              AND green = @green
            LIMIT 1;";

        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("white", normalizedColorIdentityCode.Contains('W'));
        command.Parameters.AddWithValue("blue", normalizedColorIdentityCode.Contains('U'));
        command.Parameters.AddWithValue("black", normalizedColorIdentityCode.Contains('B'));
        command.Parameters.AddWithValue("red", normalizedColorIdentityCode.Contains('R'));
        command.Parameters.AddWithValue("green", normalizedColorIdentityCode.Contains('G'));

        return await command.ExecuteScalarAsync() as string;
    }

    private static async Task<DeckRecord?> GetDeckById(NpgsqlConnection connection, long deckId, long userId)
    {
        const string sql = @"
            SELECT d.deck_id, d.user_id, d.color_identity_id, ci.code, ci.name,
                   d.archetype_id, a.name, d.deck_name, d.commander, d.bracket,
                   d.wins, d.losses, d.description, d.created_at, d.updated_at,
                   COALESCE((SELECT SUM(c.quantity) FROM mtg_private.collection_cards c
                             WHERE c.deck_id = d.deck_id AND c.user_id = d.user_id), 0)::int,
                   d.command_zone_cards::text, d.companion
            FROM decks d
            JOIN color_identities ci ON ci.color_identity_id = d.color_identity_id
            LEFT JOIN archetypes a ON a.archetype_id = d.archetype_id
            WHERE d.deck_id = @deckId AND d.user_id = @userId
            LIMIT 1;";

        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("deckId", deckId);
        command.Parameters.AddWithValue("userId", userId);

        await using var reader = await command.ExecuteReaderAsync();
        if (!await reader.ReadAsync())
        {
            return null;
        }

        return MapDeck(reader);
    }

    private static DeckRecord MapDeck(NpgsqlDataReader reader)
    {
        return new DeckRecord
        {
            DeckId = reader.GetInt64(0),
            UserId = reader.GetInt64(1),
            ColorIdentityId = reader.GetInt16(2),
            ColorIdentityCode = reader.GetString(3),
            ColorIdentityName = reader.GetString(4),
            ArchetypeId = reader.IsDBNull(5) ? null : reader.GetInt64(5),
            ArchetypeName = reader.IsDBNull(6) ? null : reader.GetString(6),
            DeckName = reader.GetString(7),
            Commander = reader.GetString(8),
            Bracket = reader.GetInt16(9),
            Wins = reader.GetInt32(10),
            Losses = reader.GetInt32(11),
            Description = reader.IsDBNull(12) ? null : reader.GetString(12),
            CreatedAt = reader.GetFieldValue<DateTimeOffset>(13),
            UpdatedAt = reader.GetFieldValue<DateTimeOffset>(14),
            CardCount = reader.GetInt32(15),
            CommandZoneCards = JsonSerializer.Deserialize<List<CommandZoneCardRecord>>(reader.GetString(16), JsonSerializerOptions.Web) ?? [],
            Companion = reader.IsDBNull(17) ? null : reader.GetString(17)
        };
    }
}
