#!/usr/bin/env bash
# Shared by deploy.sh and deploy-codex.sh. The entry point supplies DEPLOY_ENDPOINT.
set -euo pipefail

# Detect framework from package.json
detect_framework() {
    local pkg_json="$1"

    if [ ! -f "$pkg_json" ]; then
        echo "null"
        return
    fi

    local content
    content=$(node -e '
        const pkg = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8").replace(/^\uFEFF/, ""));
        console.log(Object.keys({...pkg.dependencies, ...pkg.devDependencies}).join("\n"));
    ' "$pkg_json")

    # Helper to check if a package exists in dependencies or devDependencies.
    # Use exact matching by default, with a separate prefix matcher for scoped
    # package families like "@remix-run/".
    has_dep_exact() {
        grep -Fqx -- "$1" <<< "$content"
    }

    has_dep_prefix() {
        grep -q "^$1" <<< "$content"
    }

    # Order matters - check more specific frameworks first

    # Blitz
    if has_dep_exact "blitz"; then echo "blitzjs"; return; fi

    # Next.js
    if has_dep_exact "next"; then echo "nextjs"; return; fi

    # Gatsby
    if has_dep_exact "gatsby"; then echo "gatsby"; return; fi

    # Remix
    if has_dep_prefix "@remix-run/"; then echo "remix"; return; fi

    # React Router (v7 framework mode)
    if has_dep_prefix "@react-router/"; then echo "react-router"; return; fi

    # TanStack Start
    if has_dep_exact "@tanstack/start"; then echo "tanstack-start"; return; fi

    # Astro
    if has_dep_exact "astro"; then echo "astro"; return; fi

    # Hydrogen (Shopify)
    if has_dep_exact "@shopify/hydrogen"; then echo "hydrogen"; return; fi

    # SvelteKit
    if has_dep_exact "@sveltejs/kit"; then echo "sveltekit-1"; return; fi

    # Svelte (standalone)
    if has_dep_exact "svelte"; then echo "svelte"; return; fi

    # Nuxt
    if has_dep_exact "nuxt"; then echo "nuxtjs"; return; fi

    # Vue with Vitepress
    if has_dep_exact "vitepress"; then echo "vitepress"; return; fi

    # Vue with Vuepress
    if has_dep_exact "vuepress"; then echo "vuepress"; return; fi

    # Gridsome
    if has_dep_exact "gridsome"; then echo "gridsome"; return; fi

    # SolidStart
    if has_dep_exact "@solidjs/start"; then echo "solidstart-1"; return; fi

    # Docusaurus
    if has_dep_exact "@docusaurus/core"; then echo "docusaurus-2"; return; fi

    # RedwoodJS
    if has_dep_prefix "@redwoodjs/"; then echo "redwoodjs"; return; fi

    # Hexo
    if has_dep_exact "hexo"; then echo "hexo"; return; fi

    # Eleventy
    if has_dep_exact "@11ty/eleventy"; then echo "eleventy"; return; fi

    # Angular / Ionic Angular
    if has_dep_exact "@ionic/angular"; then echo "ionic-angular"; return; fi
    if has_dep_exact "@angular/core"; then echo "angular"; return; fi

    # Ionic React
    if has_dep_exact "@ionic/react"; then echo "ionic-react"; return; fi

    # Create React App
    if has_dep_exact "react-scripts"; then echo "create-react-app"; return; fi

    # Ember
    if has_dep_exact "ember-cli" || has_dep_exact "ember-source"; then echo "ember"; return; fi

    # Dojo
    if has_dep_exact "@dojo/framework"; then echo "dojo"; return; fi

    # Polymer
    if has_dep_prefix "@polymer/"; then echo "polymer"; return; fi

    # Preact
    if has_dep_exact "preact"; then echo "preact"; return; fi

    # Stencil
    if has_dep_exact "@stencil/core"; then echo "stencil"; return; fi

    # UmiJS
    if has_dep_exact "umi"; then echo "umijs"; return; fi

    # Sapper (legacy Svelte)
    if has_dep_exact "sapper"; then echo "sapper"; return; fi

    # Saber
    if has_dep_exact "saber"; then echo "saber"; return; fi

    # Sanity
    if has_dep_exact "sanity"; then echo "sanity-v3"; return; fi
    if has_dep_prefix "@sanity/"; then echo "sanity"; return; fi

    # Storybook
    if has_dep_prefix "@storybook/"; then echo "storybook"; return; fi

    # NestJS
    if has_dep_exact "@nestjs/core"; then echo "nestjs"; return; fi

    # Elysia
    if has_dep_exact "elysia"; then echo "elysia"; return; fi

    # Hono
    if has_dep_exact "hono"; then echo "hono"; return; fi

    # Fastify
    if has_dep_exact "fastify"; then echo "fastify"; return; fi

    # h3
    if has_dep_exact "h3"; then echo "h3"; return; fi

    # Nitro
    if has_dep_exact "nitropack"; then echo "nitro"; return; fi

    # Express
    if has_dep_exact "express"; then echo "express"; return; fi

    # Vite (generic - check last among JS frameworks)
    if has_dep_exact "vite"; then echo "vite"; return; fi

    # Parcel
    if has_dep_exact "parcel"; then echo "parcel"; return; fi

    # No framework detected
    echo "null"
}

# List untracked files using an empty temporary index so even tracked secrets
# are filtered by project ignore files. Never change the project's Git state.
stage_project() {
    local project="$1" name
    git init --quiet --bare "$TEMP_DIR/list.git"
    local -a list=(git -C "$project" --git-dir="$TEMP_DIR/list.git" --work-tree="$project"
        ls-files --others -z --exclude=node_modules/ --exclude=.git/ --exclude=.vercel/)
    "${list[@]}" --exclude-per-directory=.gitignore > "$TEMP_DIR/candidates"
    # Keep the real worktree's parent .gitignore, info/exclude and global
    # excludes. --no-index applies the rules even to previously tracked files.
    local parent="$project" ancestor status=0
    : > "$TEMP_DIR/ignored"
    while [[ ! -e "$parent/.git" && "$parent" != "/" ]]; do
        ancestor=$(dirname -- "$parent")
        [[ "$ancestor" != "$parent" ]] || break
        parent="$ancestor"
    done
    if [[ -e "$parent/.git" ]]; then
        git -C "$project" check-ignore --no-index --stdin -z \
            < "$TEMP_DIR/candidates" > "$TEMP_DIR/ignored" || status=$?
        if (( status > 1 )); then
            echo "Cannot check local Git exclusions. Upload cancelled." >&2
            exit 1
        fi
    fi
    if [[ -f "$project/.vercelignore" ]]; then
        "${list[@]}" --exclude-from="$project/.vercelignore" > "$TEMP_DIR/vercel"
    fi
    # Match each independent list by raw filename bytes. A negation in
    # .vercelignore never re-includes a file ignored by Git, or vice versa.
    node -e '
        const fs = require("node:fs");
        const files = (file) => fs.readFileSync(file, "latin1").split("\0").filter(Boolean);
        const ignored = new Set(files(process.argv[1]));
        const allowed = fs.existsSync(process.argv[2]) ? new Set(files(process.argv[2])) : null;
        for (const name of files(process.argv[3])) {
            if (!ignored.has(name) && (!allowed || allowed.has(name))) {
                process.stdout.write(name + "\0", "latin1");
            }
        }
    ' "$TEMP_DIR/ignored" "$TEMP_DIR/vercel" "$TEMP_DIR/candidates" > "$TEMP_DIR/allowed"
    while IFS= read -r -d '' name; do
        case "/$name" in
            */.git/*|*/.git|*/node_modules/*|*/.vercel/*|*/.env|*/.env.*|*/.ai-repository-local/*|*/.agent-artifacts/*|*/.specify/*|*/spec/spec-*/*|*/sql-guard.json|*/logs/sql-audit.log) continue ;;
        esac
        [[ -f "$project/$name" && ! -L "$project/$name" ]] || continue
        printf '%s\0' "$name"
    done < "$TEMP_DIR/allowed" > "$TEMP_DIR/files"
    if [[ ! -s "$TEMP_DIR/files" ]]; then
        echo "No deployable files after applying ignore rules." >&2
        exit 1
    fi
    mkdir -p "$STAGING_DIR"
    tar -C "$project" -cf - --no-recursion --null -T "$TEMP_DIR/files" | tar -C "$STAGING_DIR" -xf -
}

INPUT_PATH="${1:-.}"
TEMP_DIR=$(mktemp -d)
TEMP_DIR=$(cd "$TEMP_DIR" && pwd -P)
trap 'rm -rf -- "$TEMP_DIR"' EXIT
TARBALL="$TEMP_DIR/project.tgz"
STAGING_DIR="$TEMP_DIR/staging"
FRAMEWORK="null"

if [[ -f "$INPUT_PATH" && "$INPUT_PATH" == *.tgz ]]; then
    # The caller owns the archive. Do not unpack, rewrite or delete it.
    TARBALL="$INPUT_PATH"
elif [[ -d "$INPUT_PATH" ]]; then
    PROJECT_PATH=$(cd -- "$INPUT_PATH" && pwd -P)
    if [[ "$TEMP_DIR/" == "$PROJECT_PATH/"* ]]; then
        echo "Set TMPDIR outside the project before packaging." >&2
        exit 1
    fi
    stage_project "$PROJECT_PATH"
    FRAMEWORK=$(detect_framework "$STAGING_DIR/package.json")
    if [[ ! -f "$STAGING_DIR/package.json" ]]; then
        shopt -s nullglob
        html=("$STAGING_DIR"/*.html)
        if [[ ${#html[@]} -eq 1 && -f "${html[0]}" && "${html[0]}" != "$STAGING_DIR/index.html" ]]; then
            mv -- "${html[0]}" "$STAGING_DIR/index.html"
        fi
    fi
    tar -czf "$TARBALL" -C "$STAGING_DIR" .
else
    echo "Input must be a directory or a .tgz file." >&2
    exit 1
fi

echo "Deploying (framework: $FRAMEWORK)..." >&2
UPLOAD_CODE=$(curl -sS --connect-timeout 15 --max-time 180 -o "$TEMP_DIR/result.json" \
    -w '%{http_code}' -X POST "$DEPLOY_ENDPOINT" -F "file=@$TARBALL" -F "framework=$FRAMEWORK")
if [[ ! "$UPLOAD_CODE" =~ ^2[0-9][0-9]$ ]]; then
    echo "Upload failed (HTTP $UPLOAD_CODE)." >&2
    exit 1
fi

# Parse JSON without echoing raw service errors or claim tokens into diagnostics.
PREVIEW_URL=$(node -e '
    try {
        const result = JSON.parse(require("fs").readFileSync(0, "utf8"));
        const url = new URL(result.previewUrl);
        if (result.error || url.protocol !== "https:" || url.username || url.password) throw new Error();
        console.log(url.href);
    } catch {
        console.error("Invalid deployment response or missing HTTPS preview URL.");
        process.exit(1);
    }
' < "$TEMP_DIR/result.json")

echo "Preview URL: $PREVIEW_URL" >&2
deadline=$((SECONDS + 300))
for ((attempt = 1; attempt <= 60; attempt++)); do
    remaining=$((deadline - SECONDS))
    (( remaining > 0 )) || break
    timeout=$((remaining < 15 ? remaining : 15))
    if ! HTTP_CODE=$(curl -sS -L --proto '=https' --proto-redir '=https' --max-redirs 5 \
        --connect-timeout 5 --max-time "$timeout" -o /dev/null -w '%{http_code}' "$PREVIEW_URL"); then
        HTTP_CODE=000
    fi
    case "$HTTP_CODE" in
        2[0-9][0-9])
            echo "Preview responded (HTTP $HTTP_CODE)." >&2
            cat "$TEMP_DIR/result.json"
            printf '\n'
            exit 0 ;;
        000|5[0-9][0-9]) ;;
        *) echo "Preview not ready (HTTP $HTTP_CODE)." >&2; exit 1 ;;
    esac
    if (( attempt < 60 && SECONDS < deadline )); then
        remaining=$((deadline - SECONDS))
        sleep "$((remaining < 5 ? remaining : 5))"
    fi
done
echo "Preview timed out (last HTTP ${HTTP_CODE:-000})." >&2
exit 1
