using System;

namespace Microi.net
{
    /// <summary>
    /// Separates server-event execution from caller-controlled transport flags.
    /// Event suppression never grants permissions or changes caller identity.
    /// </summary>
    public static class CoreFormV8EventPolicy
    {
        public static bool ShouldRunClientEvents(DiyTableRowParam param, bool isInsert = false)
        {
            if (!string.Equals(param?._InvokeType, InvokeType.Client.ToString(), StringComparison.OrdinalIgnoreCase))
                return false;

            // Only the Core-owned metadata insert can avoid duplicate physical DDL.
            if (isInsert && param.NativeDiyFieldInsert
                && string.Equals(param.FormEngineKey, "diy_field", StringComparison.OrdinalIgnoreCase))
                return false;

            // Client input cannot suppress security/ownership/validation events.
            if (!param._TrustedServerInvocation)
                return true;

            var flag = param._RunV8Event?.Trim();
            return !string.Equals(flag, "0", StringComparison.OrdinalIgnoreCase)
                && !string.Equals(flag, "false", StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// Preserve a Core-only marker across the server's typed-argument adapter.
        /// JSON and anonymous objects have no such marker. Do not copy auth flags.
        /// </summary>
        public static void PreserveNativeContext(object source, DiyTableRowParam target)
        {
            if (target != null && source is DiyTableRowParam original)
                target.NativeDiyFieldInsert = original.NativeDiyFieldInsert;
        }
    }
}
