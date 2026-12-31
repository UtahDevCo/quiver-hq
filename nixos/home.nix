# /home/chris/dev/quiver-hq/nixos/home.nix
{ pkgs, lib, config, inputs, ... }:

let
  render-cli = pkgs.stdenv.mkDerivation {
    pname = "render-cli";
    version = "2.15.1";
    src = pkgs.fetchurl {
      url = "https://github.com/render-oss/cli/releases/download/v2.15.1/cli_2.15.1_linux_amd64.zip";
      sha256 = "1gq0djz31v41gvr1a3pwf3z022617ik83xl7h64md79vf80847df";
    };
    nativeBuildInputs = [ pkgs.unzip ];
    unpackPhase = "unzip $src";
    installPhase = ''
      mkdir -p $out/bin
      cp cli_v2.15.1 $out/bin/render
      chmod +x $out/bin/render
    '';
  };

  # Upstream release binary, because nixpkgs lags well behind Stripe's releases
  stripeCliReleases = {
    aarch64-darwin = { asset = "mac-os_arm64"; sha256 = "62d86719984e29a2bd0ed079dd8ff731624cff9b29990acec927f5c60c5c1436"; };
    x86_64-linux = { asset = "linux_x86_64"; sha256 = "01b4e0fcac2c7486d9f428290784f49b8ecba37339c17bc705fb2d8a1f5ed5ff"; };
  };
  stripeCliRelease = stripeCliReleases.${pkgs.stdenv.hostPlatform.system} or null;
  stripe-cli =
    if stripeCliRelease == null then pkgs.stripe-cli
    else pkgs.stdenv.mkDerivation rec {
      pname = "stripe-cli";
      version = "1.55.9";
      src = pkgs.fetchurl {
        url = "https://github.com/stripe/stripe-cli/releases/download/v${version}/stripe_${version}_${stripeCliRelease.asset}.tar.gz";
        sha256 = stripeCliRelease.sha256;
      };
      unpackPhase = "tar -xzf $src";
      installPhase = ''
        mkdir -p $out/bin
        cp stripe $out/bin/stripe
        chmod +x $out/bin/stripe
      '';
    };

  alpaca-cli = pkgs.buildGoModule {
    pname = "alpaca-cli";
    version = "0.0.11";
    src = pkgs.fetchFromGitHub {
      owner = "alpacahq";
      repo = "cli";
      rev = "v0.0.11";
      hash = "sha256-c49q7I+0H7SheMiVr/XBnxAD6X8gHLULn3RNyNKGQ+g=";
    };
    subPackages = [ "cmd/alpaca" ];
    vendorHash = "sha256-1jWJQwzS3PZlwX49hAJk8DGaIN2wUt6mzXilpSVKXFM=";
    meta = {
      description = "Alpaca Trading API CLI";
      mainProgram = "alpaca";
      homepage = "https://github.com/alpacahq/cli";
    };
  };

  # Claude Code pinned ahead of nixpkgs. Bump with ./claude-code/update.sh, then rebuild.
  claudeCode = pkgs.claude-code.override {
    manifest = lib.importJSON ./claude-code/manifest.zst.json;
  };

  # PWD-aware claude shim. aoe launches `claude` directly via tmux, bypassing
  # direnv/.envrc — so we route by working directory in the binary itself.
  # ~/.local/bin sits before /etc/profiles/... in PATH (see daemon env).
  claudeShim = pkgs.writeShellScript "claude" ''
    case "$PWD/" in
      "$HOME/dev/quiver-hq/projects/zamp/"*) \
        export CLAUDE_CONFIG_DIR="$HOME/.claude-zamp" ;;
      "$HOME/dev/quiver-hq/projects/zamp-worktrees/"*) \
        export CLAUDE_CONFIG_DIR="$HOME/.claude-zamp" ;;
      "$HOME/dev/quiver-hq/projects/foundation-web/"*) \
        export CLAUDE_CONFIG_DIR="$HOME/.claude-foundation" ;;
      "$HOME/dev/quiver-hq/projects/foundation-web-worktrees/"*) \
        export CLAUDE_CONFIG_DIR="$HOME/.claude-foundation" ;;
    esac
    exec ${claudeCode}/bin/claude "$@"
  '';
in
{
  # Set your username and home directory
  home.username = if pkgs.stdenv.isDarwin then "christopher" else "chris";
  home.homeDirectory = if pkgs.stdenv.isDarwin then "/Users/christopher" else "/home/chris";

  home.file = {
    # force = true: the native Claude Code self-updater repoints
    # ~/.local/bin/claude to its versioned binary, which otherwise blocks HM
    # activation. Always reinstall our PWD-aware shim over whatever is there.
    ".local/bin/claude" = {
      source = claudeShim;
      force = true;
    };
    ".marks/dev".source = config.lib.file.mkOutOfStoreSymlink "${config.home.homeDirectory}/dev";
    ".marks/hq".source = config.lib.file.mkOutOfStoreSymlink "${config.home.homeDirectory}/dev/quiver-hq";
    ".marks/j".source = config.lib.file.mkOutOfStoreSymlink "${config.home.homeDirectory}/dev/quiver-hq/projects/job-harvester";
    ".marks/jh".source = config.lib.file.mkOutOfStoreSymlink "${config.home.homeDirectory}/dev/quiver-hq/projects/job-harvester";
    ".marks/tah".source = config.lib.file.mkOutOfStoreSymlink "${config.home.homeDirectory}/dev/quiver-hq/projects/therapyanimalhub.com";
    ".marks/tk".source = config.lib.file.mkOutOfStoreSymlink "${config.home.homeDirectory}/dev/quiver-hq/projects/trikin";
    ".marks/v2".source = config.lib.file.mkOutOfStoreSymlink "${config.home.homeDirectory}/dev/quiver-hq/projects/quiver-photos-v2";
    ".marks/v3".source = config.lib.file.mkOutOfStoreSymlink "${config.home.homeDirectory}/dev/quiver-hq/projects/quiver-photos-v2";
    ".marks/w".source = config.lib.file.mkOutOfStoreSymlink "${config.home.homeDirectory}/dev/quiver-hq/projects/wiley";
    ".gemini".source = config.lib.file.mkOutOfStoreSymlink "${config.home.homeDirectory}/.agents";
      ".config/ghostty/config".text = ''
      theme = Catppuccin Mocha
      font-family = "JetBrainsMono Nerd Font"
      font-size = 12
      window-decoration = false
    '';
  };

  home.sessionVariables = lib.optionalAttrs pkgs.stdenv.isLinux {
    PUPPETEER_EXECUTABLE_PATH = "/etc/profiles/per-user/chris/bin/google-chrome";
    CHROME_PATH = "/etc/profiles/per-user/chris/bin/google-chrome";
  };

  home.enableNixpkgsReleaseCheck = false;

  # Add any user-specific packages you want.
  home.packages = with pkgs; lib.filter (x: x != null) [
    (if pkgs.stdenv.isLinux then render-cli else null)
    alpaca-cli
    stripe-cli
    flarectl
    (inputs.self.packages.${pkgs.stdenv.hostPlatform.system}.quiver-secrets or null)
    (inputs.self.packages.${pkgs.stdenv.hostPlatform.system}.quiver-sleep or null)
    (inputs.self.packages.${pkgs.stdenv.hostPlatform.system}.controller or null)
    (inputs.self.packages.${pkgs.stdenv.hostPlatform.system}.interactive-mission or null)
    (inputs.self.packages.${pkgs.stdenv.hostPlatform.system}.risky-mission or null)
    (inputs.self.packages.${pkgs.stdenv.hostPlatform.system}.quiver-sync or null)
    git 
    (direnv.overrideAttrs (oldAttrs: { doCheck = false; }))
    nix-direnv 
    nodejs_24
    bun
    # gh 2.99.0 adds `--attach` for media in PRs/issues/comments. nixpkgs is still
    # on 2.98.0, so pin the release until it catches up (then drop this override).
    (gh.overrideAttrs (old: {
      version = "2.99.0";
      src = fetchFromGitHub {
        owner = "cli";
        repo = "cli";
        tag = "v2.99.0";
        hash = "sha256-+66P7F+UBhqV+B/ak1LqzK8X5z+z9PLN2XhIB9FJyPg=";
      };
      vendorHash = "sha256-bVc4dhDapAp1YtO06C/nSrdxllpEhVFC2iZNPmjsJkI=";
    }))
    (github-copilot-cli.overrideAttrs (oldAttrs: {
      doInstallCheck = false;
    }))
    google-cloud-sdk 
    gemini-cli
    claudeCode
    (if pkgs.stdenv.isLinux then codex else null)
    (inputs.codex-desktop.packages.${pkgs.stdenv.hostPlatform.system}.codex-desktop or null)
    (inputs.self.packages.${pkgs.stdenv.hostPlatform.system}.antigravity-cli or null)
    (inputs.self.packages.${pkgs.stdenv.hostPlatform.system}.antigravity-manager or null)
    (inputs.self.packages.${pkgs.stdenv.hostPlatform.system}.antigravity-ide or null)
    (if pkgs.stdenv.isLinux then dbeaver-bin else null)
    fzf socat lsof
    ffmpeg
    (if pkgs.stdenv.isLinux then appimage-run else null)
    (if pkgs.stdenv.isLinux then wl-clipboard else null)
    zellij
    (if pkgs.stdenv.isLinux then ghostty else null)
    (if pkgs.stdenv.isLinux then (warp-terminal.override { waylandSupport = true; }) else null)
    (if pkgs.stdenv.isLinux then noto-fonts else null)
    (if pkgs.stdenv.isLinux then noto-fonts-color-emoji else null)
    # signal-desktop is provided system-wide via the flake's latest upstream
    # build (see pn54 configuration.nix / flake.nix signalDesktopPackage).
  ];

  programs.yt-dlp = {
    enable = true;
    package = pkgs.yt-dlp.override { javascriptSupport = false; };
    settings = {
      js-runtimes = "node";
    };
  };

  programs.vscode = {
    enable = pkgs.stdenv.isLinux;
    package = if pkgs.stdenv.isLinux then pkgs.vscode-fhs else pkgs.vscode;
  };

  # Configure Zed editor
  programs.zed-editor = {
    enable = true;
    package = if pkgs.stdenv.isDarwin then null else pkgs.zed-editor;
    extensions = [ "nix" "toml" "rust" ];
    userSettings = {
      features = {
        copilot = true;
      };
      ui_font_family = "JetBrainsMono Nerd Font";
      buffer_font_family = "JetBrainsMono Nerd Font";
      theme = {
        mode = "system";
        dark = "One Dark";
        light = "One Light";
      };
    };
  };

  # Configure OpenCode AI Agent
  programs.opencode = {
    enable = true;
  };

  xdg.desktopEntries = lib.optionalAttrs pkgs.stdenv.isLinux {
    beeper = {
      name = "Beeper";
      exec = "appimage-run /home/chris/dev/quiver-hq/assets/Beeper-4.2.670-x86_64.AppImage %u";
      icon = "/home/chris/dev/quiver-hq/assets/icon.png";
      comment = "Unified messenger";
      categories = [ "Network" "InstantMessaging" ];
      terminal = false;
      settings = {
        Type = "Application";
      };
    };

    google-calendar = {
      name = "Google Calendar";
      genericName = "Calendar";
      exec = "google-chrome-stable --app=https://calendar.google.com";
      icon = "google-calendar";
      terminal = false;
      categories = [ "Office" "Calendar" ];
      mimeType = [ "text/html" ];
    };

    # Override the packaged entry so Electron uses the libsecret backend.
    # Niri isn't recognized as GNOME/KDE, so Electron otherwise falls back to
    # plaintext storage and refuses to persist the sign-in.
    claude-desktop = {
      name = "Claude";
      genericName = "AI Assistant";
      comment = "Desktop application for Claude.ai";
      exec = "claude-desktop --password-store=gnome-libsecret %U";
      icon = "claude-desktop";
      terminal = false;
      categories = [ "Utility" "Development" ];
      mimeType = [ "x-scheme-handler/claude" ];
      startupNotify = true;
      actions = {
        NewChat = {
          name = "New chat";
          exec = "claude-desktop --password-store=gnome-libsecret claude://claude.ai/new";
        };
        NewCode = {
          name = "New Claude Code session";
          exec = "claude-desktop --password-store=gnome-libsecret claude://code/new";
        };
      };
      settings = {
        StartupWMClass = "claude-desktop";
        SingleMainWindow = "true";
        Keywords = "AI;Chat;Assistant;Claude;Code;LLM;";
      };
    };

    vibetyper = {
      name = "VibeTyper";
      exec = "env NO_DESKTOP_ENTRY=1 PASSWORD_STORE_BACKEND=gnome-libsecret appimage-run /home/chris/bin/VibeTyper.AppImage --password-store=gnome-libsecret %u";
      icon = "/home/chris/bin/vibe-typer.png";
      comment = "AI Voice Typing";
      categories = [ "Utility" "AudioVideo" ];
      terminal = false;
      mimeType = [ "x-scheme-handler/vibetyper" ];
      settings = {
        Type = "Application";
      };
    };
  };

  # Configure Git declaratively
  programs.git = {
    enable = true;
    signing.format = "openpgp";
    settings = {
      user.name = "Chris Esplin";
      user.email = "chris@chrisesplin.com";
      init.defaultBranch = "master";
      core.editor = "vim";
      credential.helper = "cache";
      alias = {
        co = "checkout";
        br = "branch";
        ci = "commit";
        st = "status";
        lg = "log --color --graph --pretty=format:'%Cred%h%Creset -%C(yellow)%d%Creset %s %Cgreen(%cr) %C(bold blue)<%an>%Creset' --abbrev-commit";
        nuke = "!git for-each-ref --format='%(if)%(worktreepath)%(then)%(else)%(refname:short)%(end)' refs/heads | grep -vxE '|main|master' | xargs -r git branch -D";
        upstream = "!git push -u origin HEAD";
        new = "co -b";
        remove = "br -D";
        "remove-remote" = "push origin --delete";
      };
    };
  };

  # .zshenv, so non-interactive SSH commands (herdr machine add) find ~/.local/bin.
  home.sessionPath = [ "$HOME/.local/bin" ];

  # Configure Zsh
  programs.zsh = {
    enable = true;

    oh-my-zsh = {
      enable = true;
      plugins = [ "git" "gh" "direnv" "gcloud" "jump" ];
      theme = "robbyrussell";
    };

    initContent = ''
      # 0. Ensure Homebrew and basic system tools are in PATH immediately
      # Run brew shellenv first so Nix, local shims (~/.local/bin), and repo bins keep priority.
      [[ -x /opt/homebrew/bin/brew ]] && eval "$(/opt/homebrew/bin/brew shellenv)"
      export PATH="$HOME/.local/bin:$HOME/bin:$HOME/.nix-profile/bin:$PATH"

      # Prisma 7 on NixOS: point to nix-provided schema-engine so prisma generate
      # skips the CDN download (linux-nixos binaries are not always published).
      export PRISMA_SCHEMA_ENGINE_BINARY="${pkgs.prisma-engines}/bin/schema-engine"
      export PATH="$HOME/.npm-global/bin:$PATH"
      export NIX_LD_LIBRARY_PATH="/run/current-system/sw/share/nix-ld/lib"

      alias ll="ls -al"
      alias dc="docker compose"
      alias zshrc='vim ~/dev/quiver-hq/nixos/home.nix'
      alias reload='(cd ~/dev/quiver-hq && ${if pkgs.stdenv.isDarwin then "sudo darwin-rebuild switch --flake .#quiver-mac" else "sudo nixos-rebuild switch --flake .#$(hostname)"}) && exec zsh'
      alias agide='antigravity-ide'
      alias upgrade-agy='cd ~/dev/quiver-hq && bun ~/.gemini/config/skills/antigravity-upgrade/scripts/upgrade.js --auto --rebuild && cd -'
      alias opsignin='eval $(op signin)'
      alias copilot='copilot'
      alias zed='zeditor'
      alias taildrop='tailscale file get /home/chris/Downloads'

      # Fix tildes (~) appearing before/after pasted text (Zellij/Ghostty compatibility)
      unset zle_bracketed_paste

      # 1. Setup Path
      export GOPATH=$HOME/go
      export PATH=$HOME/dev/quiver-hq/bin:$GOPATH/bin:$PATH
      export BUN_INSTALL="$HOME/.bun"
      export PATH="$BUN_INSTALL/bin:$PATH"

      # 2. Fetch API Keys with 1Password
      # Only export when `op read` actually returns a value. A failed read (op
      # not authenticated) must leave the var UNSET, not empty — an exported
      # empty string shadows the real key in .env.local for every child process
      # (dotenv/bun/Next never override an already-defined env var).
      if [[ -z "$GEMINI_API_KEY" ]]; then
          _gemini_key=$(op read "op://Dev/quiver-hq/GEMINI_API_KEY" 2>/dev/null)
          [[ -n "$_gemini_key" ]] && export GEMINI_API_KEY="$_gemini_key"
          unset _gemini_key
      fi
      if [[ -z "$ANTIGRAVITY_API_KEY" && -n "$GEMINI_API_KEY" ]]; then
          export ANTIGRAVITY_API_KEY="$GEMINI_API_KEY"
      fi

      # flarectl gets the Cloudflare admin token from 1Password ("Cloudflare"
      # item, "api token" field) per call. It is never exported: projects set
      # their own CF_API_TOKEN in .env files, and a global one would shadow them.
      flarectl() {
          local token="$CF_API_TOKEN"
          [[ -z "$token" ]] && token=$(op item get 6ocb2zo2nvdovhiwk33noy7s7i --fields 'label=api token' --reveal 2>/dev/null)
          if [[ -z "$token" ]]; then
              echo "flarectl: no Cloudflare token (is 1Password unlocked?)" >&2
              return 1
          fi
          CF_API_TOKEN="$token" command flarectl "$@"
      }

      # 3.5. Setup Ghostty shell integration
      if [[ -n "$GHOSTTY_RESOURCES_DIR" ]]; then
          source "$GHOSTTY_RESOURCES_DIR/shell-integration/zsh/ghostty-integration"
      fi

      # 3. Setup direnv
      eval "$(direnv hook zsh)"

      # 4. Auto-attach to zellij (optional, only if not already in a session)
      if [[ -z "$ZELLIJ" && $- == *i* ]]; then
          if zellij list-sessions 2>/dev/null | grep -q "EXITED"; then
              zellij delete-all-sessions --force
          fi
          # Uncomment the line below if you want to automatically start zellij
          # zellij attach -c default
      fi

      # 5. Fix jump plugin to resolve symlinks to physical paths
      # This prevents landing in the Nix store when jumping to a mark
      jump() {
          local mark=$1
          if [[ -z "$mark" ]]; then
              echo "Usage: jump <mark>"
              return 1
          fi
          if [[ -L "$HOME/.marks/$mark" ]]; then
              cd -P "$HOME/.marks/$mark"
          else
              cd "$HOME/.marks/$mark" 2>/dev/null || echo "No such mark: $mark"
          fi
      }

      # pk - Kill process(es) by port number
      # Usage: pk [port]
      #   With port: kills process on specified port
      #   Without port: kills processes on the dev-server/aux ports used by the
      #     quiver-hq subprojects (see QUIVER_DEV_PORTS below). Docker infra ports
      #     (Postgres, Redis, MySQL, Vitess, etc.) are intentionally left alone.
      pk() {
          local port=$1

          # Dev-server + aux dev-tool ports actually used by the subprojects.
          #   3000 foundation-web / quiver-photos-v2 / zamp company
          #   3001 zamp admin      3002 zamp partner    3003 zamp shopify
          #   3004 zamp background 3005 zamp api        3007 zamp buyer
          #   3050 foundation-integrations              3100 therapyanimalhub.com
          #   3300 tools gtd       3310 tools wkt       3400 job-harvester
          #   3600 wiley           3700 trikin          3800 k1
          #   3900 utahdevco.com
          #   4000 chrisesplin.com 5173 k1-fork / zamp-technical-success
          #   5556 zamp prisma studio                   6006/6007 storybook
          #   8000 k1-fork / zamp-technical-success backend
          #   8288 inngest         8787 stripe fwd      8788 wrangler pages
          local QUIVER_DEV_PORTS=(
              3000 3001 3002 3003 3004 3005 3007
              3050 3100 3300 3310 3400 3600 3700 3800 3900 4000
              5173 5556 6006 6007 8000 8288 8787 8788
          )

          # Function to kill a single port
          kill_port() {
              local p=$1
              local pids=$(lsof -ti :$p 2>/dev/null)

              # Fall back to ss if lsof doesn't work
              if [ -z "$pids" ]; then
                  pids=$(ss -tlnp 2>/dev/null | grep ":$p " | grep -oP 'pid=\K[0-9]+')
              fi

              if [ -n "$pids" ]; then
                  echo "Killing process(es) on port $p: $pids"
                  kill -9 $=pids 2>/dev/null
                  if [ $? -eq 0 ]; then
                      echo "  ✓ Port $p freed"
                  else
                      echo "  ✗ Failed to kill process on port $p"
                  fi
              else
                  echo "No process found on port $p"
              fi
          }

          if [ -n "$port" ]; then
              # Kill specific port
              kill_port $port
          else
              echo "Killing quiver-hq dev ports..."
              for p in $QUIVER_DEV_PORTS; do
                  kill_port $p
              done

              echo ""
              echo "Done!"
          fi
      }
    '';

    logoutExtra = ''
      # Clean up orphaned dev processes on shell exit
      quiver-monitor kill >/dev/null 2>&1
    '';
  };

  systemd.user.services.cli-pinger = lib.mkIf pkgs.stdenv.isLinux {
    Unit = {
      Description = "Ping Antigravity, Claude (foundation + zamp), and Codex CLIs to keep session quotas warm";
    };
    Service = {
      Type = "oneshot";
      WorkingDirectory = "/home/chris/dev/quiver-hq/projects/tools";
      ExecStart = "/home/chris/dev/quiver-hq/projects/tools/apps/cli-pinger/cli-ping.sh";
      Environment = [
        "HOME=%h"
        "PATH=/run/current-system/sw/bin:/etc/profiles/per-user/chris/bin:%h/.nix-profile/bin:%h/.npm-global/bin"
      ];
    };
  };

  systemd.user.timers.cli-pinger = lib.mkIf pkgs.stdenv.isLinux {
    Unit = {
      Description = "Trigger CLI pinger every ~5 hours";
    };
    Timer = {
      OnCalendar = [
        "*-*-* 00:00:00"
        "*-*-* 05:05:00"
        "*-*-* 10:10:00"
        "*-*-* 15:15:00"
        "*-*-* 20:20:00"
      ];
      Unit = "cli-pinger.service";
      Persistent = true;
    };
    Install = {
      WantedBy = [ "timers.target" ];
    };
  };

  # Drafts Trikin's ready payments as one ACH batch in Maple Mark until Maple Mark's API exists.
  # Credentials are systemd-creds files on this box; see projects/trikin/maple-draft/src/run.ts.
  # Every maple-* run shares one Chrome profile, so each takes the same flock and waits its turn.
  systemd.user.services.maple-draft = lib.mkIf pkgs.stdenv.isLinux {
    Unit = {
      Description = "Draft Trikin's ready payments as an ACH batch in Maple Mark";
    };
    Service = {
      Type = "oneshot";
      WorkingDirectory = "/home/chris/dev/quiver-hq/projects/trikin/maple-draft";
      # --dry-run stops before Draft; drop it once a real batch has checked out end to end.
      ExecStart = "${pkgs.util-linux}/bin/flock %h/.local/state/maple-draft/run.lock ${pkgs.xvfb-run}/bin/xvfb-run -a /etc/profiles/per-user/chris/bin/node src/run.ts";
      LoadCredentialEncrypted = [
        "maple-password:%h/.config/maple-draft/password.cred"
        "maple-draft-secret:%h/.config/maple-draft/trikin-secret.cred"
      ];
      TimeoutStartSec = "15min";
      Environment = [
        "HOME=%h"
        "TZ=America/Denver"
        "PATH=/run/current-system/sw/bin:/etc/profiles/per-user/chris/bin"
      ];
    };
  };

  # 7 AM makes the bank's same-day cutoff; 1 PM catches the day's later approvals for the next business day.
  systemd.user.timers.maple-draft = lib.mkIf pkgs.stdenv.isLinux {
    Unit = {
      Description = "Run the Maple Mark draft bot four times each weekday";
    };
    Timer = {
      OnCalendar = [
        # 8 AM, 12 PM, 2 PM and 4 PM Central. 4 PM Central is Maple Mark's same-day cutoff, so
        # that batch is for Andy's evening approval and goes out the next business day.
        "Mon..Fri *-*-* 07:00:00 America/Denver"
        "Mon..Fri *-*-* 11:00:00 America/Denver"
        "Mon..Fri *-*-* 13:00:00 America/Denver"
        "Mon..Fri *-*-* 15:00:00 America/Denver"
      ];
      Unit = "maple-draft.service";
      Persistent = true;
    };
    Install = {
      WantedBy = [ "timers.target" ];
    };
  };

  # Same bot, read-only in the bank: posts Receiving's and Settlement's OFX exports to Trikin.
  systemd.user.services.maple-statements = lib.mkIf pkgs.stdenv.isLinux {
    Unit = {
      Description = "Pull Trikin's Maple Mark statements into Trikin";
    };
    Service = {
      Type = "oneshot";
      WorkingDirectory = "/home/chris/dev/quiver-hq/projects/trikin/maple-draft";
      ExecStart = "${pkgs.util-linux}/bin/flock %h/.local/state/maple-draft/run.lock ${pkgs.xvfb-run}/bin/xvfb-run -a /etc/profiles/per-user/chris/bin/node src/run.ts --statements";
      LoadCredentialEncrypted = [
        "maple-password:%h/.config/maple-draft/password.cred"
        "maple-draft-secret:%h/.config/maple-draft/trikin-secret.cred"
      ];
      TimeoutStartSec = "10min";
      Environment = [
        "HOME=%h"
        "TZ=America/Denver"
        "PATH=/run/current-system/sw/bin:/etc/profiles/per-user/chris/bin"
      ];
    };
  };

  # Evenings, clear of the 7 AM / 1 PM draft runs that share the Chrome profile.
  systemd.user.timers.maple-statements = lib.mkIf pkgs.stdenv.isLinux {
    Unit = {
      Description = "Pull Trikin's Maple Mark statements every evening";
    };
    Timer = {
      OnCalendar = [ "*-*-* 18:00:00 America/Denver" ];
      Unit = "maple-statements.service";
      Persistent = true;
    };
    Install = {
      WantedBy = [ "timers.target" ];
    };
  };

  # Same bot, read-only in the bank: drafted batches the Activity Center shows Processed are marked funded in Trikin.
  systemd.user.services.maple-funding = lib.mkIf pkgs.stdenv.isLinux {
    Unit = {
      Description = "Mark Trikin's processed Maple Mark batches funded";
    };
    Service = {
      Type = "oneshot";
      WorkingDirectory = "/home/chris/dev/quiver-hq/projects/trikin/maple-draft";
      ExecStart = "${pkgs.util-linux}/bin/flock %h/.local/state/maple-draft/run.lock ${pkgs.xvfb-run}/bin/xvfb-run -a /etc/profiles/per-user/chris/bin/node src/run.ts --funding";
      LoadCredentialEncrypted = [
        "maple-password:%h/.config/maple-draft/password.cred"
        "maple-draft-secret:%h/.config/maple-draft/trikin-secret.cred"
      ];
      TimeoutStartSec = "10min";
      Environment = [
        "HOME=%h"
        "TZ=America/Denver"
        "PATH=/run/current-system/sw/bin:/etc/profiles/per-user/chris/bin"
      ];
    };
  };

  # Hourly at :30 from 7:30 AM to 6:30 PM Central, so the dashboard shows a payment funded within
  # about an hour of Maple Mark processing it, and the 7:30 run flags any draft lost overnight
  # before the 8 AM draft. Quiet unless something was funded or needs a look; a run with nothing
  # awaiting funding doesn't log in to the bank.
  systemd.user.timers.maple-funding = lib.mkIf pkgs.stdenv.isLinux {
    Unit = {
      Description = "Mark processed Maple Mark batches funded, hourly on weekdays";
    };
    Timer = {
      OnCalendar = [ "Mon..Fri *-*-* 06..17:30:00 America/Denver" ];
      Unit = "maple-funding.service";
      Persistent = true;
    };
    Install = {
      WantedBy = [ "timers.target" ];
    };
  };

  # The funding check once more at 3 PM Central, alerting about batches still waiting on approval
  # so Andy can approve them before Maple Mark's 4 PM Central cutoff.
  systemd.user.services.maple-funding-nudge = lib.mkIf pkgs.stdenv.isLinux {
    Unit = {
      Description = "Mark processed Maple Mark batches funded and nudge about unapproved ones";
    };
    Service = {
      Type = "oneshot";
      WorkingDirectory = "/home/chris/dev/quiver-hq/projects/trikin/maple-draft";
      ExecStart = "${pkgs.util-linux}/bin/flock %h/.local/state/maple-draft/run.lock ${pkgs.xvfb-run}/bin/xvfb-run -a /etc/profiles/per-user/chris/bin/node src/run.ts --funding --nudge";
      LoadCredentialEncrypted = [
        "maple-password:%h/.config/maple-draft/password.cred"
        "maple-draft-secret:%h/.config/maple-draft/trikin-secret.cred"
      ];
      TimeoutStartSec = "10min";
      Environment = [
        "HOME=%h"
        "TZ=America/Denver"
        "PATH=/run/current-system/sw/bin:/etc/profiles/per-user/chris/bin"
      ];
    };
  };

  systemd.user.timers.maple-funding-nudge = lib.mkIf pkgs.stdenv.isLinux {
    Unit = {
      Description = "Nudge about unapproved Maple Mark batches at 3 PM Central";
    };
    Timer = {
      OnCalendar = [ "Mon..Fri *-*-* 14:00:00 America/Denver" ];
      Unit = "maple-funding-nudge.service";
      Persistent = true;
    };
    Install = {
      WantedBy = [ "timers.target" ];
    };
  };

  # Early weekday DOM health check: logs into Maple Mark and verifies the ACH Batch page landmarks
  # 30 minutes before the 7 AM draft, emailing Chris if Maple Mark changed their UI overnight.
  systemd.user.services.maple-check = lib.mkIf pkgs.stdenv.isLinux {
    Unit = {
      Description = "Verify Maple Mark ACH Batch DOM before morning draft runs";
    };
    Service = {
      Type = "oneshot";
      WorkingDirectory = "/home/chris/dev/quiver-hq/projects/trikin/maple-draft";
      ExecStart = "${pkgs.util-linux}/bin/flock %h/.local/state/maple-draft/run.lock ${pkgs.xvfb-run}/bin/xvfb-run -a /etc/profiles/per-user/chris/bin/node src/run.ts --check";
      LoadCredentialEncrypted = [
        "maple-password:%h/.config/maple-draft/password.cred"
        "maple-draft-secret:%h/.config/maple-draft/trikin-secret.cred"
      ];
      TimeoutStartSec = "5min";
      Environment = [
        "HOME=%h"
        "TZ=America/Denver"
        "PATH=/run/current-system/sw/bin:/etc/profiles/per-user/chris/bin"
      ];
    };
  };

  systemd.user.timers.maple-check = lib.mkIf pkgs.stdenv.isLinux {
    Unit = {
      Description = "Run Maple Mark DOM check every weekday at 6:30 AM Mountain";
    };
    Timer = {
      OnCalendar = [ "Mon..Fri *-*-* 06:30:00 America/Denver" ];
      Unit = "maple-check.service";
      Persistent = false;
    };
    Install = {
      WantedBy = [ "timers.target" ];
    };
  };

  # Localhost webhook for on-demand Maple Mark drafts triggered from Trikin's admin dashboard
  # via the pn54 Cloudflare Tunnel (see nixos/hosts/pn54/fizzy.nix).
  systemd.user.services.maple-draft-webhook = lib.mkIf pkgs.stdenv.isLinux {
    Unit = {
      Description = "Webhook server to trigger Maple Mark ACH draft runs from Trikin";
      After = [ "network-online.target" ];
    };
    Service = {
      Type = "simple";
      WorkingDirectory = "/home/chris/dev/quiver-hq/projects/trikin/maple-draft";
      ExecStart = "/etc/profiles/per-user/chris/bin/node src/server.ts";
      Restart = "always";
      RestartSec = "5s";
      LoadCredentialEncrypted = [
        "maple-password:%h/.config/maple-draft/password.cred"
        "maple-draft-secret:%h/.config/maple-draft/trikin-secret.cred"
      ];
      Environment = [
        "HOME=%h"
        "TZ=America/Denver"
        "MAPLE_WEBHOOK_PORT=7891"
        "MAPLE_FLOCK_BIN=${pkgs.util-linux}/bin/flock"
        "MAPLE_XVFB_BIN=${pkgs.xvfb-run}/bin/xvfb-run"
        "PATH=/run/current-system/sw/bin:/etc/profiles/per-user/chris/bin"
      ];
    };
    Install = {
      WantedBy = [ "default.target" ];
    };
  };

  systemd.user.services.quiver-sleep-monitor = lib.mkIf pkgs.stdenv.isLinux {
    Unit = {
      Description = "Quiver Sleep Monitor Service";
    };
    Service = {
      Type = "simple";
      ExecStart = "${inputs.self.packages.${pkgs.stdenv.hostPlatform.system}.quiver-sleep}/bin/quiver-sleep monitor";
      Restart = "always";
      Environment = [
        "HOME=%h"
        "PATH=/run/current-system/sw/bin:/etc/profiles/per-user/chris/bin:%h/.nix-profile/bin"
      ];
    };
  };

  programs.bash.enable = false;
  home.stateVersion = "24.11";
  programs.home-manager.enable = true;
}
