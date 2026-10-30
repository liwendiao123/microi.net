using System;
using System.Text;
using Microi.net;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Microi.Tests.Common;

public sealed class PublicResourceSignedWireRoundTripTests
{
    private static readonly string Secret = new('k', 48);

    [Theory]
    [InlineData("1.000000")]
    [InlineData("0.1000000000000000000000000001")]
    [InlineData("999999.999999")]
    public void NativeDecimalScaleSurvivesSignedStateRead(string number)
    {
        var amount = decimal.Parse(number, System.Globalization.CultureInfo.InvariantCulture);
        var state = new JObject { ["State"] = "Ready", ["OffloadPreference"] = new JObject { ["ThresholdGiBAtAdmission"] = amount } };
        var wire = PublicResourceOffloadProtocol.Seal(state, "tenant-a", Secret);
        var restored = PublicResourceOffloadProtocol.Open(wire, "tenant-a", Secret);
        Assert.NotNull(restored);
        Assert.Equal(amount, restored.SelectToken("OffloadPreference.ThresholdGiBAtAdmission")!.Value<decimal>());
        Assert.Equal(wire, PublicResourceOffloadProtocol.Seal(restored, "tenant-a", Secret));
    }

    [Theory]
    [InlineData("2026-10-28T10:00:00.000Z")]
    [InlineData("2026-10-28T18:00:00+08:00")]
    public void DateLikeOpaqueValuesStayStrings(string value)
    {
        var state = new JObject { ["Version"] = value };
        var wire = PublicResourceOffloadProtocol.Seal(state, "tenant-a", Secret);
        var restored = PublicResourceOffloadProtocol.Open(wire, "tenant-a", Secret);
        Assert.NotNull(restored);
        Assert.Equal(JTokenType.String, restored["Version"]!.Type);
        Assert.Equal(value, restored.Value<string>("Version"));
    }

    [Theory]
    [InlineData("{\"Value\":1.000000}")]
    [InlineData("{ \"Value\":1.0}")]
    [InlineData("{\"Value\":2.0}")]
    public void AlteredWireIsRejectedEvenWhenJsonMeaningIsEquivalent(string changed)
    {
        var wire = PublicResourceOffloadProtocol.Seal(new JObject { ["Value"] = 1.0 }, "tenant-a", Secret);
        var altered = Convert.ToBase64String(Encoding.UTF8.GetBytes(changed)) + wire[wire.LastIndexOf('.')..];
        Assert.Null(PublicResourceOffloadProtocol.Open(altered, "tenant-a", Secret));
    }
}
