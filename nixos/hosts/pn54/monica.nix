{ config, pkgs, ... }:

{
  # Monica v6 Personal CRM (SQLite + built-in /mcp server)
  # Image `monica:v6` is built locally on quiver-pn54 via /home/chris/monica/rebuild.sh
  virtualisation.oci-containers.containers."monica" = {
    image = "monica:v6";
    autoStart = true;
    ports = [ "127.0.0.1:7892:80" ];
    volumes = [
      "/home/chris/monica/storage:/var/www/html/storage"
    ];
    environmentFiles = [
      "/home/chris/monica/.env"
    ];
    extraOptions = [
      "--pull=never"
    ];
  };

  # Expose monica.chrisesplin.com through the existing Cloudflare Tunnel
  services.cloudflared.tunnels."92fa1834-368c-4a26-b386-848542a31e99".ingress = {
    "monica.chrisesplin.com" = "http://localhost:7892";
  };
}
