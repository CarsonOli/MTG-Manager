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
            SELECT deck_id, deck_name, command_zone_label, card_name, quantity
            FROM mtg_private.collection_cards
            WHERE user_id = @owner
            ORDER BY lower(deck_name), deck_id, position
            """, connection);
        command.Parameters.AddWithValue("owner", user.UserId);
        var decks = new List<CollectionDeck>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        CollectionDeck? deck = null;
        while (await reader.ReadAsync(ct))
        {
            var deckId = reader.GetInt64(0);
            if (deck?.DeckId != deckId)
            {
                deck = new CollectionDeck(deckId, reader.GetString(1), reader.GetString(2), []);
                decks.Add(deck);
            }
            deck.Cards.Add(new DecklistCard(reader.GetString(3), reader.GetInt32(4)));
        }
        return Ok(decks);
    }
}
