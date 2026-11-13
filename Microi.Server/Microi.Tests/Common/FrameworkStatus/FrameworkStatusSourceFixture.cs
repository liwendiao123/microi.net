using System;
using System.IO;
internal static class FrameworkStatusSourceFixture
{
    internal static string Read(string name)
    {
        if(name!="platform-framework-status.js"&&name!="platform-framework-status-live.js")throw new InvalidOperationException("FixedStatusSourceRequired");
        for(var directory=new DirectoryInfo(AppContext.BaseDirectory);directory!=null;directory=directory.Parent)
        {
            var file=Path.Combine(directory.FullName,"Microi.Server","OfficialApplications","Resource",name);
            if(File.Exists(file))return File.ReadAllText(file);
        }
        throw new FileNotFoundException("正式快照内缺少状态Managed源",name);
    }
}
