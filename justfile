# export: the document export / import plugin for arra (server side). `just` lists the recipes.
# ARRA_CORE: arra's checkout for the tests that compare against core (default: ../arra-oracle-v3, with node_modules installed).
export ARRA_CORE := env_var_or_default("ARRA_CORE", justfile_directory() + "/../arra-oracle-v3")
plugins := env_var_or_default("ARRA_PLUGINS", env_var("HOME") + "/.arra/plugins")

default:
    @just --list

# parse every server file and check plugin.json is valid JSON
check:
    bun build --no-bundle index.ts ex-*.ts --outdir /tmp/arra-export-check >/dev/null
    bun -e 'JSON.parse(require("fs").readFileSync("plugin.json","utf8"))' && echo "ok: server files parse, plugin.json is JSON"
    just build-page

# build the Export page (type B bundle): React, the router and @arra/ui stay external, the Studio lends them. Commit export.page.mjs.
# --production makes the JSX call react/jsx-runtime (without it bun emits react/jsx-dev-runtime, which the Studio does not lend).
build-page:
    bun build page/index.tsx --production --format=esm --target=browser --minify --outfile=export.page.mjs --external react --external react-dom/client --external react/jsx-runtime --external react-router-dom --external @arra/ui

# type-check the server files, the page's plain modules and the tests (needs arra's checkout for typescript and bun-types)
tsc:
    "$ARRA_CORE/node_modules/.bin/tsc" --noEmit -p tsconfig.json --typeRoots "$ARRA_CORE/node_modules"

# unit tests always; the parity, wire and drift tests too when arra's checkout is found (they say "skip" when it is not)
test:
    bun test --isolate tests/

# rewrite ex-tables.json from arra's drizzle schema (ARRA_CORE=<checkout>)
tables:
    bun scripts/gen-tables.ts

# copy this checkout into arra's plugin folder (a no-op when it already is that folder)
install:
    #!/usr/bin/env bash
    set -euo pipefail
    dest="{{plugins}}/export"
    if [ "$(cd "$dest" 2>/dev/null && pwd -P)" = "$(pwd -P)" ]; then echo "already installed here: $dest"; exit 0; fi
    mkdir -p "$dest"
    rsync -a --exclude .git --exclude node_modules --exclude tests --exclude scripts ./ "$dest/"
    echo "installed: $dest (arra picks it up without a restart)"

# bump the CalVer version (yy.m.d-alpha.HMM) in plugin.json and package.json; `just calver --check` only prints
calver *ARGS:
    bun scripts/calver.ts {{ARGS}}
