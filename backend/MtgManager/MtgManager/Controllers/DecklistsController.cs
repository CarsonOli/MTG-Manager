using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using MtgManager.Data;
using MtgManager.Dtos;
using MtgManager.Services;
using Npgsql;
using NpgsqlTypes;

namespace MtgManager.Controllers;

[ApiController, Authorize, Route("api/decks/{deckId:long:min(1)}/decklist")]
public class DecklistsController(DbConnectionFactory db, CurrentUserService currentUser, CardScanService scanner) : ControllerBase
{
    private NpgsqlCommand OwnerCommand(string sql, NpgsqlConnection connection, long deckId)
    {
        var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("deck", deckId);
        command.Parameters.AddWithValue("owner", currentUser.GetUser(User)!.UserId);
        return command;
    }

    [HttpGet]
    public async Task<IActionResult> Get(long deckId, CancellationToken ct)
    {
        if (currentUser.GetUser(User) is null) return Unauthorized();
        await using var connection = db.CreateConnection();
        await connection.OpenAsync(ct);
        await using var command = OwnerCommand("""
            SELECT COALESCE(l.revision, 0), COALESCE(l.cards, '[]'::jsonb)::text
            FROM decks d LEFT JOIN decklists l USING (deck_id)
            WHERE d.deck_id = @deck AND d.user_id = @owner
            """, connection, deckId);
        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) return NotFound();
        return Ok(new DecklistDto { Revision = reader.GetInt32(0),
            Cards = JsonSerializer.Deserialize<List<DecklistCard>>(reader.GetString(1), JsonSerializerOptions.Web)! });
    }

    [HttpPut]
    public async Task<IActionResult> Save(long deckId, DecklistDto list, CancellationToken ct)
    {
        if (currentUser.GetUser(User) is null) return Unauthorized();
        if (list.Cards.Any(c => c is null || string.IsNullOrWhiteSpace(c.Name) || c.Name.Any(char.IsControl)))
            return BadRequest("Each card needs a single-line name.");
        var cards = list.Cards.Select(c => c with { Name = c.Name.Trim() }).ToList();
        if (cards.DistinctBy(c => c.Name, StringComparer.OrdinalIgnoreCase).Count() != cards.Count)
            return BadRequest("Combine repeated names into one quantity.");

        await using var connection = db.CreateConnection();
        await connection.OpenAsync(ct);
        await using var transaction = await connection.BeginTransactionAsync(ct);
        // Serialize first-time saves and protect the owner's deck against concurrent deletion.
        await using var owner = OwnerCommand("SELECT 1 FROM decks WHERE deck_id=@deck AND user_id=@owner FOR UPDATE", connection, deckId);
        if (await owner.ExecuteScalarAsync(ct) is null) return NotFound();

        const string sql = """
            INSERT INTO decklists (deck_id, revision, cards)
            SELECT @deck, 1, @cards WHERE @revision = 0 OR EXISTS (SELECT 1 FROM decklists WHERE deck_id=@deck)
            ON CONFLICT (deck_id) DO UPDATE SET revision=decklists.revision+1, cards=EXCLUDED.cards
            WHERE decklists.revision=@revision RETURNING revision
            """;
        await using var save = new NpgsqlCommand(sql, connection, transaction);
        save.Parameters.AddWithValue("deck", deckId);
        save.Parameters.AddWithValue("revision", list.Revision);
        save.Parameters.AddWithValue("cards", NpgsqlDbType.Jsonb, JsonSerializer.Serialize(cards));
        if (await save.ExecuteScalarAsync(ct) is not int revision)
            return Conflict("This decklist changed in another session. Copy your edits and reopen the list before saving.");
        await transaction.CommitAsync(ct);
        return Ok(new DecklistDto { Revision = revision, Cards = cards });
    }

    [HttpPost("scan"), EnableRateLimiting("photo-scans"), RequestSizeLimit(CardScanService.MaxBytes + 65536)]
    public async Task<IActionResult> Scan(long deckId, IFormFile image, CancellationToken ct)
    {
        if (currentUser.GetUser(User) is null) return Unauthorized();
        if (image.Length is 0 or > CardScanService.MaxBytes) return BadRequest("Choose an image of up to 12 MB.");
        await using (var connection = db.CreateConnection())
        {
            await connection.OpenAsync(ct);
            await using var owner = OwnerCommand("SELECT 1 FROM decks WHERE deck_id=@deck AND user_id=@owner", connection, deckId);
            if (await owner.ExecuteScalarAsync(ct) is null) return NotFound();
        }
        try { return Ok(await scanner.ReadAsync(image, ct)); }
        catch (InvalidDataException ex) { return BadRequest(ex.Message); }
        catch (ScanException ex) { return StatusCode(ex.Status, ex.Message); }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        { return StatusCode(504, "Recognition timed out. Try a smaller group of cards."); }
        catch (HttpRequestException) { return StatusCode(502, "The recognition service is unavailable. Try again later."); }
        catch (JsonException) { return StatusCode(502, "The scan could not be read. Try a clearer photo."); }
    }
}
