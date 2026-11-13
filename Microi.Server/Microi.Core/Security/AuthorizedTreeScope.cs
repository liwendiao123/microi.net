using System;
using System.Collections.Generic;
using System.Linq;

namespace Microi.net
{
    /// <summary>输入必须是当前租户、当前用户已通过原 Client FormEngine 授权过滤的完整有界快照。</summary>
    public sealed class AuthorizedTreeNode
    {
        public string Id { get; }
        public string ParentId { get; }
        public decimal Sort { get; }
        public AuthorizedTreeNode(string id, string parentId, decimal sort = 0)
        { Id = id; ParentId = parentId; Sort = sort; }
    }

    /// <summary>纯组织树集合原子，不读库、不授予权限、不接受客户端声称的授权。</summary>
    public static class AuthorizedTreeScope
    {
        public const int MaximumSnapshotNodes = 10000;

        public static IReadOnlyList<string> Resolve(IEnumerable<AuthorizedTreeNode> authorizedSnapshot, string selectedId, bool includeDescendants = false)
        {
            if (authorizedSnapshot == null) throw new ArgumentNullException(nameof(authorizedSnapshot));
            if (string.IsNullOrWhiteSpace(selectedId)) throw new InvalidOperationException("TreeSelectionRequired");
            // 完整读取和上限同时验证；禁止静默Take截断后把缺页树当作完整权限范围。
            var nodes = new Dictionary<string, AuthorizedTreeNode>(StringComparer.OrdinalIgnoreCase);
            foreach (var node in authorizedSnapshot)
            {
                if (node == null || string.IsNullOrWhiteSpace(node.Id) || node.Id != node.Id.Trim())
                    throw new InvalidOperationException("AuthorizedTreeNodeInvalid");
                if (!nodes.TryAdd(node.Id, node)) throw new InvalidOperationException("AuthorizedTreeDuplicateId");
                if (nodes.Count > MaximumSnapshotNodes) throw new InvalidOperationException("AuthorizedTreeSnapshotBudgetExceeded");
            }
            if (!nodes.TryGetValue(selectedId, out var selected)) throw new InvalidOperationException("TreeSelectionNotAuthorized");
            if (!includeDescendants) return Array.AsReadOnly(new[] { selected.Id });
            var children = nodes.Values.Where(n => !string.IsNullOrWhiteSpace(n.ParentId))
                .GroupBy(n => n.ParentId, StringComparer.OrdinalIgnoreCase)
                .ToDictionary(g => g.Key, g => g.OrderBy(n => n.Sort).ThenBy(n => n.Id, StringComparer.Ordinal).ToArray(), StringComparer.OrdinalIgnoreCase);
            var queue = new Queue<AuthorizedTreeNode>(); queue.Enqueue(selected);
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var output = new List<string>();
            while (queue.Count != 0)
            {
                var node = queue.Dequeue();
                if (!seen.Add(node.Id)) throw new InvalidOperationException("AuthorizedTreeCycleDetected");
                output.Add(node.Id);
                if (children.TryGetValue(node.Id, out var descendants))
                    foreach (var child in descendants) queue.Enqueue(child);
            }
            // 未授权中间节点不在快照中，算法从不跨过它寻找更深的记录；无关孤儿不会混入结果。
            return output.AsReadOnly();
        }
    }
}
