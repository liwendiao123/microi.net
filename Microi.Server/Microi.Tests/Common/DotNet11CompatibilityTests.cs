using System.Runtime.Serialization;
using Dos.ORM;

namespace Microi.Tests.Common;

public sealed class DotNet11CompatibilityTests
{
    [Fact]
    public void DosClonePreservesObjectIdentityWithinTheClone()
    {
        var source = new CloneNode { Value = "source" };
        var child = new CloneNode { Value = "child", First = source };
        source.First = child;
        source.Second = child;

        var clone = Assert.IsType<CloneNode>(DataUtils.Clone(source));

        Assert.NotSame(source, clone);
        Assert.Equal("source", clone.Value);
        Assert.NotSame(child, clone.First);
        Assert.Equal("child", clone.First!.Value);
        Assert.Same(clone.First, clone.Second);
        Assert.Same(clone, clone.First.First);
    }

    [DataContract]
    private sealed class CloneNode
    {
        [DataMember]
        public string? Value { get; set; }

        [DataMember]
        public CloneNode? First { get; set; }

        [DataMember]
        public CloneNode? Second { get; set; }
    }
}
