using System.ComponentModel.DataAnnotations;

namespace MtgManager.Dtos;

// Payload for creating and updating Commander decks.
public class DeckUpsertRequest
{
    [Required, StringLength(120, MinimumLength = 1)]
    public string DeckName { get; set; } = string.Empty;

    [Required, StringLength(120, MinimumLength = 1)]
    public string Commander { get; set; } = string.Empty;

    // Supports one or more command-zone cards, including a selected Background.
    public List<CommandZoneCardRequest> CommandZoneCards { get; set; } = [];

    [StringLength(120)]
    public string? Companion { get; set; }

    [Range(1, 5)]
    public short Bracket { get; set; }

    [Required]
    public short ColorIdentityId { get; set; }

    public long? ArchetypeId { get; set; }

    [Range(0, int.MaxValue)]
    public int Wins { get; set; }

    [Range(0, int.MaxValue)]
    public int Losses { get; set; }

    [StringLength(5000)]
    public string? Description { get; set; }
}

public class CommandZoneCardRequest
{
    [Required, StringLength(120, MinimumLength = 1)]
    public string Name { get; set; } = string.Empty;

    [Required, RegularExpression("^(commander|background)$")]
    public string Role { get; set; } = "commander";
}
