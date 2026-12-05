namespace Microi.net
{
    /// <summary>从接口执行路径记录调用排行计数，由宿主在后台持久化。</summary>
    public interface IApiCallCountRecorder
    {
        void Record(string osClient, string apiEngineKey, string name);
    }
}
