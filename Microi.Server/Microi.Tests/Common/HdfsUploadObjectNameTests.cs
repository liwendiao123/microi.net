using Microi.net;

namespace Microi.Tests.Common;

public sealed class HdfsUploadObjectNameTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void SameNameConcurrentUploadsHaveIndependentOriginalAndPreviewDestinations(bool guidName)
    {
        var names = new string[4096];
        Parallel.For(0, names.Length, i => names[i] = MicroiHDFS.CreateUploadObjectName("tile.png", guidName));
        Assert.Equal(names.Length, names.Distinct(StringComparer.Ordinal).Count());
        Assert.All(names, name => Assert.Matches(guidName ? "^[0-9A-HJKMNP-TV-Z]{26}$" : "^tile-[0-9A-HJKMNP-TV-Z]{26}$", name));
        var objects = names.SelectMany(name => new[] { name + ".png", name + "_origin.png" }).ToArray();
        Assert.Equal(names.Length * 2, objects.Distinct(StringComparer.Ordinal).Count());
    }

    [Theory]
    [InlineData("报告 2026.png", "报告_2026-")]
    [InlineData("a'b[1].MP4", "a_b_1_-")]
    [InlineData("archive.tar.zip", "archive_tar-")]
    public void OriginalNameModeKeepsExistingSanitizedPrefixWithoutChangingCallerExtension(string fileName, string prefix)
    {
        var name = MicroiHDFS.CreateUploadObjectName(fileName, false);
        Assert.StartsWith(prefix, name);
        Assert.Equal(prefix.Length + 26, name.Length);
        Assert.DoesNotContain("/", name);
        Assert.DoesNotContain("\\", name);
        Assert.DoesNotContain(".", name);
        Assert.NotEqual(name, MicroiHDFS.CreateUploadObjectName(fileName, false));
    }

    [Fact]
    public void GuidNameModeDoesNotExposeOriginalTitle()
    {
        var name = MicroiHDFS.CreateUploadObjectName("私有原始资料.png", true);
        Assert.Matches("^[0-9A-HJKMNP-TV-Z]{26}$", name);
        Assert.DoesNotContain("私有", name);
    }
}
