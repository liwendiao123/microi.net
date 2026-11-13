using Microi.net;

namespace Microi.Tests.Common;

public sealed class AuthorizedTreeScopeTests
{
    [Fact]
    public void DefaultFalse_ReturnsOnlySelectedNode()
        => Assert.Equal(new[] { "root" }, AuthorizedTreeScope.Resolve(new[] { new AuthorizedTreeNode("root", null), new AuthorizedTreeNode("child", "root") }, "root"));

    [Fact]
    public void Descendants_AreSortedAndCannotCrossMissingUnauthorizedParent()
    {
        var nodes = new[] { new AuthorizedTreeNode("root", null), new AuthorizedTreeNode("last", "root", 9), new AuthorizedTreeNode("first", "root", 1),
            new AuthorizedTreeNode("deep", "first"), new AuthorizedTreeNode("invisible-parent-child", "not-authorized"), new AuthorizedTreeNode("orphan", "missing") };
        Assert.Equal(new[] { "root", "first", "last", "deep" }, AuthorizedTreeScope.Resolve(nodes, "root", true));
        Assert.Throws<InvalidOperationException>(() => AuthorizedTreeScope.Resolve(nodes, "not-authorized", true));
    }

    [Fact]
    public void DuplicateIds_CaseVariantAndReachableCycles_FailClosed()
    {
        Assert.Throws<InvalidOperationException>(() => AuthorizedTreeScope.Resolve(new[] { new AuthorizedTreeNode("root", null), new AuthorizedTreeNode("ROOT", "root") }, "root", true));
        Assert.Throws<InvalidOperationException>(() => AuthorizedTreeScope.Resolve(new[] { new AuthorizedTreeNode("root", "child"), new AuthorizedTreeNode("child", "root") }, "root", true));
        Assert.Throws<InvalidOperationException>(() => AuthorizedTreeScope.Resolve(new[] { new AuthorizedTreeNode("root", "root") }, "root", true));
    }

    [Fact]
    public void DeepTree_IsIterativeAndNoPartialSnapshotIsAccepted()
    {
        var nodes = Enumerable.Range(0, AuthorizedTreeScope.MaximumSnapshotNodes).Select(i => new AuthorizedTreeNode("n" + i, i == 0 ? null : "n" + (i - 1))).ToArray();
        Assert.Equal(nodes.Length, AuthorizedTreeScope.Resolve(nodes, "n0", true).Count);
        Assert.Throws<InvalidOperationException>(() => AuthorizedTreeScope.Resolve(nodes.Append(new AuthorizedTreeNode("extra", "n0")), "n0", true));
    }

    [Fact]
    public void ScopeIsFilterOnly_AndRightPermissionIntersectionStillApplies()
    {
        var subtree = AuthorizedTreeScope.Resolve(new[] { new AuthorizedTreeNode("root", null), new AuthorizedTreeNode("child", "root") }, "root", true);
        var rightRows = new[] { (Id: "mine", Department: "child", Allowed: true), (Id: "forbidden", Department: "child", Allowed: false), (Id: "outside", Department: "other", Allowed: true) };
        Assert.Equal(new[] { "mine" }, rightRows.Where(row => row.Allowed && subtree.Contains(row.Department)).Select(row => row.Id));
    }
}
