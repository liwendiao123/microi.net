var app = WebApplication.Create(args);
app.MapGet("/guance-probe", () => "guance-ok");
app.Run();
