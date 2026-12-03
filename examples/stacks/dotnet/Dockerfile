# Corner Shop as an ASP.NET Core minimal API. Built with the SDK, run on the ASP.NET runtime.
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src
COPY shop.csproj .
RUN dotnet restore
COPY Program.cs .
RUN dotnet publish -c Release --no-restore -o /out

FROM mcr.microsoft.com/dotnet/aspnet:8.0
WORKDIR /app
COPY --from=build /out .
# Inside a container the app listens on every interface; the published port decides who can reach it.
ENV HOST=0.0.0.0 PORT=4483
USER $APP_UID
EXPOSE 4483
ENTRYPOINT ["dotnet", "shop.dll"]
