namespace Microi.net
{
    internal static class AiLocalMediaCatalogLimits
    {
        // 档位总量包括停用的历史身份；单次变更另有限额，避免扩容后放大一轮模型探测的成本。
        internal const int MaximumProfiles = 128;
        internal const int MaximumProfileChanges = 32;
    }
}
