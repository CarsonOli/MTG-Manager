using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MtgManager.Data;
using MtgManager.Dtos;
using MtgManager.Services;
using Npgsql;

namespace MtgManager.Controllers;

[ApiController, Authorize, Route("api/collection")]
public class CollectionController(DbConnectionFactory db, CurrentUserService currentUser) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Get(CancellationToken ct)
    {
        var user = currentUser.GetUser(User);
        if (user is null) return Unauthorized();

        // Read the owner's decks and reviewed lists together so quantities reflect one database snapshot.
        await using var connection = db.CreateConnection();
        await connection.OpenAsync(ct);
        await using var command = new NpgsqlCommand("""
            SELECT d.deck_id, d.deck_name, d.commander, l.cards::text
            FROM decks d JOIN decklists l USING (deck_id)
            WHERE d.user_id = @owner AND jsonb_array_length(l.cards) > 0
            ORDER BY lower(d.deck_name), d.deck_id
            """, connection);
        command.Parameters.AddWithValue("owner", user.UserId);
        var decks = new List<CollectionDeck>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            decks.Add(new CollectionDeck(reader.GetInt64(0), reader.GetString(1), reader.GetString(2),
                JsonSerializer.Deserialize<List<DecklistCard>>(reader.GetString(3), JsonSerializerOptions.Web)!));
        }
        return Ok(decks);
    }
}
