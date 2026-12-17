using System.ComponentModel.DataAnnotations;

namespace MtgManager.Dtos;

public record DecklistCard(
    [Required, StringLength(250)] string Name,
    [Range(1, 999)] int Quantity);

public class DecklistDto
{
    [Range(0, int.MaxValue)]
    public int Revision { get; init; }

    [Required, MaxLength(500)]
    public required List<DecklistCard> Cards { get; init; }
}

// Each inner list is one column, in physical photo order. Blank names are unreadable slots.
public record ScannedCard(string Name, bool Uncertain);
public record ScanUsage(int InputTokens, int OutputTokens);
public record ScanResult(List<List<ScannedCard>> Columns)
{
    public string? Model { get; init; }
    public ScanUsage? Usage { get; init; }
}

public record CollectionDeck(long DeckId, string DeckName, string Commander, List<DecklistCard> Cards);
