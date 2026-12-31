{ config, pkgs, ... }:

{
  # Monica Companion PWA (FSRS face trainer + Gemini Quick Capture + Google Contacts enrichment)
  systemd.services.monica-companion = {
    description = "Monica Companion PWA (people.chrisesplin.com)";
    after = [ "network.target" "docker-monica.service" ];
    wantedBy = [ "multi-user.target" ];

    serviceConfig = {
      User = "chris";
      Group = "users";
      WorkingDirectory = "/home/chris/monica-companion/app";
      EnvironmentFile = "/home/chris/monica-companion/.env";
      ExecStart = "${pkgs.bun}/bin/bun run src/server/index.ts";
      Restart = "always";
      RestartSec = 3;
    };
  };

  # Expose people.chrisesplin.com through the existing Cloudflare Tunnel
  services.cloudflared.tunnels."92fa1834-368c-4a26-b386-848542a31e99".ingress = {
    "people.chrisesplin.com" = "http://localhost:7893";
  };
}
