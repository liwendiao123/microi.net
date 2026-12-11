using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using Jint;
using Jint.Native;
using Jint.Native.Object;
using Jint.Runtime.Descriptors;
using Jint.Runtime.Interop;
using Newtonsoft.Json.Linq;

namespace Microi.net
{
    /// <summary>只将 V8.Param 投影为可写的 JavaScript 值，其余 V8 成员继续使用原来的宿主绑定。</summary>
    internal static class V8ScriptParameterBinding
    {
        private static readonly ConditionalWeakTable<Engine, Binding> Bindings = new();

        internal static ObjectInstance Bind(Engine engine, V8EngineParam context)
        {
            var input = context.ScriptParameterRoot ?? context.Param;
            var binding = Bindings.GetValue(engine, _ => new Binding());

            // 接口的全局 V8 与主脚本、同一表单的事件阶段可能共用 Engine 和上下文。
            // 只延续同一输入的 Param 改动，其余 V8 成员按原流程重新绑定。
            if (!ReferenceEquals(binding.Context, context) || !ReferenceEquals(binding.Input, input))
            {
                binding.Context = context;
                binding.Input = input;
                binding.Value = new ValueSlot(new Projection(engine), input);
            }

            var wrapper = ObjectWrapper.Create(engine, context);
            wrapper.FastSetProperty(nameof(V8EngineParam.Param),
                new ProjectedProperty(binding.Value, PropertyFlag.Writable | PropertyFlag.Enumerable));
            // 保留 Jint 原有的首字母小写绑定。两个拼写共享同一可写值。
            wrapper.FastSetProperty("param", new ProjectedProperty(binding.Value, PropertyFlag.Writable));
            return wrapper;
        }

        private sealed class Projection
        {
            private readonly Engine _engine;
            private JsObject _objectPrototype;
            private GetSetPropertyDescriptor _arrayCount;

            internal Projection(Engine engine) => _engine = engine;

            internal JsValue ToValue(JToken input) => input switch
            {
                JObject obj => ToObject(obj),
                JArray array => ToArray(array),
                JValue scalar => JsValue.FromObject(_engine, scalar.Value),
                _ => JsValue.FromObject(_engine, input)
            };

            private JsObject ToObject(JObject source)
            {
                _objectPrototype ??= CreateObjectPrototype(_engine);
                var target = new JsObject(_engine) { Prototype = _objectPrototype };
                foreach (var member in source.Properties())
                {
                    // 只在读取时展开子树；读取一个命名参数不应物化同请求中的整批明细。
                    var property = member.Value is JObject or JArray
                        ? PropertyDescriptor.CreateLazy((Projection: this, Input: member.Value),
                            static state => state.Projection.ToValue(state.Input))
                        : new PropertyDescriptor(ToValue(member.Value), writable: true, enumerable: true, configurable: true);
                    target.FastSetProperty(member.Name, property);
                }
                return target;
            }

            private JsArray ToArray(JArray source)
            {
                var target = AllocateArray(source);
                Stack<(JArray Source, JsArray Target)> pending = null;
                AppendItems(source, target);
                // 连续数组层级使用显式栈，不消耗 CLR 递归栈。
                while (pending?.Count > 0)
                {
                    var child = pending.Pop();
                    AppendItems(child.Source, child.Target);
                }
                return target;

                void AppendItems(JArray items, JsArray array)
                {
                    var index = 0u;
                    foreach (var item in items)
                    {
                        if (item is JArray child)
                        {
                            var nested = AllocateArray(child);
                            array[index++] = nested;
                            (pending ??= new Stack<(JArray, JsArray)>()).Push((child, nested));
                        }
                        else
                        {
                            array[index++] = ToValue(item);
                        }
                    }
                }
            }

            private JsArray AllocateArray(JArray source)
            {
                // 数组长度已知，先让 Jint 按原容量限制检查，再填槽位，避免每项都重设 length。
                var length = (uint)source.Count;
                var result = new JsArray(_engine, length, length);
                _arrayCount ??= CreateCountProperty(_engine, array => array.Get("length", array));
                result.FastSetProperty("Count", new GetSetPropertyDescriptor(_arrayCount.Get, _arrayCount.Set,
                    enumerable: false, configurable: true));
                return result;
            }
        }

        private static JsObject CreateObjectPrototype(Engine engine)
        {
            var prototype = new JsObject(engine);
            var getValue = new ClrFunction(engine, "GetValue", (receiver, arguments) =>
            {
                if (receiver is not ObjectInstance obj || arguments.Length == 0
                    || !arguments[0].IsString() || !obj.HasOwnProperty(arguments[0]))
                    return JsValue.Null;

                var value = obj.Get(arguments[0], obj);
                if (value is not (JsObject or JsArray))
                    return value;

                // GetValue 是历史 CLR 入口。有脚本用它给类型为 JObject/JToken 的宿主 API 传值。
                // 仅在显式调用时复制当前数据，普通属性读取和数组回调仍直接使用 JS 值。
                var serialized = new Jint.Native.Json.JsonSerializer(engine).Serialize(value);
                return serialized.IsString()
                    ? JsValue.FromObject(engine, JToken.Parse(serialized.AsString()))
                    : JsValue.Null;
            });
            prototype.FastSetProperty("GetValue",
                new PropertyDescriptor(getValue, writable: true, enumerable: false, configurable: true));
            prototype.FastSetProperty("Count", CreateCountProperty(engine,
                obj => obj.GetOwnProperties().Count(member => member.Value.Enumerable)));
            return prototype;
        }

        private static GetSetPropertyDescriptor CreateCountProperty(Engine engine, System.Func<ObjectInstance, JsValue> read)
        {
            // Count 兼容旧 CLR 集合，同时允许请求或脚本把同名键用作普通业务字段。
            var getter = new ClrFunction(engine, "get Count", (receiver, _) => read((ObjectInstance)receiver));
            var setter = new ClrFunction(engine, "set Count", (receiver, arguments) =>
            {
                ((ObjectInstance)receiver).CreateDataProperty("Count", arguments[0]);
                return JsValue.Undefined;
            });
            return new GetSetPropertyDescriptor(getter, setter, enumerable: false, configurable: true);
        }

        private sealed class ValueSlot
        {
            private Projection _projection;
            private JToken _input;
            private JsValue _value;

            internal ValueSlot(Projection projection, JToken input)
            {
                _projection = projection;
                _input = input;
            }

            internal JsValue Value
            {
                get
                {
                    if (_projection != null)
                        Value = _projection.ToValue(_input);
                    return _value;
                }
                set
                {
                    _value = value;
                    _projection = null;
                    _input = null;
                }
            }
        }

        private sealed class ProjectedProperty : PropertyDescriptor
        {
            private readonly ValueSlot _slot;

            internal ProjectedProperty(ValueSlot slot, PropertyFlag flags)
                : base(flags | PropertyFlag.CustomJsValue) => _slot = slot;

            protected override JsValue CustomValue
            {
                get => _slot.Value;
                set => _slot.Value = value;
            }
        }

        private sealed class Binding
        {
            internal V8EngineParam Context { get; set; }
            internal JToken Input { get; set; }
            internal ValueSlot Value { get; set; }
        }
    }
}
