using System;
using System.Collections.Generic;
using Microi.net;
using Newtonsoft.Json.Linq;
using Xunit;

namespace Microi.Tests.Core;

public sealed class EmptyDatabaseCoreOwnershipRegressionTests
{
    [Theory]
    [InlineData("diy_lang")]
    [InlineData("DIY_LANG")]
    [InlineData("diy_component")]
    [InlineData("sys_post")]
    [InlineData("microi_icon")]
    [InlineData("mic_day_word")]
    public void HistoricalBusinessOwnershipCannotRemovePlatformSeedMenus(string platformTable)
    {
        var rows = new[]
        {
            new JObject { ["Id"] = "platform", ["Name"] = "平台字典", ["TableName"] = platformTable },
            new JObject { ["Id"] = "business", ["Name"] = "业务", ["TableName"] = "legacy_business_order" }
        };
        var removed = EmptyDatabaseReleaseService.BuildRemovableApplicationMenuIds(
            rows, new HashSet<string>(StringComparer.OrdinalIgnoreCase),
            new HashSet<string>(new[] { platformTable, "legacy_business_order" }, StringComparer.OrdinalIgnoreCase));
        Assert.Equal(new[] { "business" }, removed);
    }
}
