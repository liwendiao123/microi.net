using System;

namespace Microi.net
{
    internal readonly record struct V8ConcurrencyDefaults(int Global, int Tenant, int Key)
    {
        // 使用 .NET 进程可见的 CPU 与内存预算，避免小容器继承宿主机规格。
        internal static V8ConcurrencyDefaults Current { get; } =
            ForHost(Environment.ProcessorCount, GC.GetGCMemoryInfo().TotalAvailableMemoryBytes);

        internal static V8ConcurrencyDefaults ForHost(int processors, long memoryBytes)
        {
            const long gibibyte = 1L << 30;
            if (processors >= 8 && memoryBytes >= 16 * gibibyte)
            {
                return new(256, 96, 80);
            }

            if (processors >= 4 && memoryBytes >= 8 * gibibyte)
            {
                return new(192, 80, 64);
            }

            return new(128, 32, 16);
        }
    }
}
