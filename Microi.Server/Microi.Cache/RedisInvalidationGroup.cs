using System;
using System.Collections.Concurrent;
using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Text;
using StackExchange.Redis;

namespace Microi.net
{
    internal sealed class RedisInvalidationGroup
    {
        private static readonly byte[] Salt = RandomNumberGenerator.GetBytes(32);
        private static readonly ConcurrentDictionary<string, RedisInvalidationGroup> Groups = new();
        private static readonly ConditionalWeakTable<IConnectionMultiplexer, RedisInvalidationGroup> Connections = new();
        private readonly object gate = new();
        private bool subscribed;
        private volatile bool available;
        private volatile object epoch = new();

        internal static RedisInvalidationGroup ForEndpoint(string endpoint)
        {
            var bytes = Encoding.UTF8.GetBytes(endpoint);
            try
            {
                var identity = Convert.ToHexString(HMACSHA256.HashData(Salt, bytes));
                return Groups.GetOrAdd(identity, static _ => new RedisInvalidationGroup());
            }
            finally { CryptographicOperations.ZeroMemory(bytes); }
        }

        internal static void Register(IConnectionMultiplexer connection, string endpoint)
            => Connections.Add(connection, ForEndpoint(endpoint));

        internal static RedisInvalidationGroup Resolve(IConnectionMultiplexer connection)
            => Connections.GetValue(connection, static _ => new RedisInvalidationGroup());

        internal bool Available => available;
        internal object Epoch => epoch;

        internal void EnsureSubscribed(Action subscribe)
        {
            lock (gate)
            {
                if (subscribed) return;
                subscribe();
                available = true;
                subscribed = true;
            }
        }

        internal void Suspended() => available = false;
        internal void Restored()
        {
            epoch = new object();
            available = true;
        }
    }
}
