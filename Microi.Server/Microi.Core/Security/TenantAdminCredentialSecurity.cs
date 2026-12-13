using System;
using System.Collections.Generic;
using System.Security.Cryptography;
using Dos.Common;

namespace Microi.net
{
    /// <summary>可信后台生成及校验可由授权管理员回显的初始口令。</summary>
    public static class TenantAdminCredentialSecurity
    {
        private const string Lowercase = "abcdefghijkmnopqrstuvwxyz";
        private const string Uppercase = "ABCDEFGHJKLMNPQRSTUVWXYZ";
        private const string Digits = "23456789";
        private const string Symbols = "!@#$%*-_=+";
        private const string Alphabet = Lowercase + Uppercase + Digits + Symbols;

        public const int DefaultPasswordLength = 18;

        // 旧空库可能保留 PwdEncode=V8。开通时写入新密码材料必须同时写入可证明的编码。
        // 未知自定义编码返回 null；绝不把哈希降级成可逆密码，也不执行租户自定义解密代码。
        internal static string DetectProvisionedPasswordEncoding(string storedPassword)
        {
            if (PasswordHashSecurity.IsRecognizedHash(storedPassword)) return PasswordHashSecurity.EncodingName;
            if (string.IsNullOrWhiteSpace(storedPassword)) return null;
            return SysUserLogic.DecodeStoredPassword(storedPassword, "DES").Code == 1 ? "DES" : null;
        }

        // 只对当前租户在主库复核通过的管理员发放入口生效，不接受请求体声明的编码。
        internal static bool CanIssueRecoverable(string tenant, Newtonsoft.Json.Linq.JObject actor) =>
            actor?["Level"].Val<int>() >= DiyCommon.MaxRoleLevel && !UserAccessKeySecurity.IsSession(actor)
            && PlatformAdministratorSecurity.IsCurrentPlatformAdministrator(tenant, actor);

        internal static string EncodeIssuedPassword(string plain)
        {
            var cipher = EncryptHelper.DESEncode(plain);
            var readback = SysUserLogic.DecodeStoredPassword(cipher, "DES");
            if (readback.Code != 1 || !OpaqueTokenSecurity.FixedEquals(readback.Data, plain))
                throw new InvalidOperationException("InitialCredentialRoundTripFailed");
            return cipher;
        }

        public static string GenerateRandomPassword(int length = DefaultPasswordLength)
        {
            if (length < 16 || length > 64)
            {
                throw new ArgumentOutOfRangeException(nameof(length), "随机密码长度必须在16到64位之间。");
            }

            using var random = RandomNumberGenerator.Create();
            var characters = new List<char>(length)
            {
                Pick(random, Lowercase),
                Pick(random, Uppercase),
                Pick(random, Digits),
                Pick(random, Symbols)
            };
            while (characters.Count < length)
            {
                characters.Add(Pick(random, Alphabet));
            }

            // Fisher-Yates with rejection sampling keeps every position unbiased.
            for (var index = characters.Count - 1; index > 0; index--)
            {
                var swapIndex = NextIndex(random, index + 1);
                (characters[index], characters[swapIndex]) = (characters[swapIndex], characters[index]);
            }
            return new string(characters.ToArray());
        }

        private static char Pick(RandomNumberGenerator random, string source)
        {
            return source[NextIndex(random, source.Length)];
        }

        private static int NextIndex(RandomNumberGenerator random, int exclusiveMax)
        {
            if (exclusiveMax <= 0 || exclusiveMax > byte.MaxValue)
            {
                throw new ArgumentOutOfRangeException(nameof(exclusiveMax));
            }

            var sample = new byte[1];
            var upperBound = 256 - (256 % exclusiveMax);
            do
            {
                random.GetBytes(sample);
            } while (sample[0] >= upperBound);
            return sample[0] % exclusiveMax;
        }
    }
}
