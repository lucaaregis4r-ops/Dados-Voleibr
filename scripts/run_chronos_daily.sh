#!/usr/bin/env bash
set -euo pipefail

export PATH="/usr/local/bin:/usr/bin:/bin:$HOME/.local/bin:$PATH"

DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )/.." >/dev/null 2>&1 && pwd )"
PYTHON_BIN="$DIR/.venv/bin/python"

cd "$DIR"
mkdir -p "$DIR/logs"

echo "=== [$(date -Iseconds)] Iniciando Chronos-2 diário ==="

if ! git pull --rebase --autostash origin main; then
    echo "ERRO: conflito ao sincronizar com origin/main antes do Chronos-2; abortando."
    git rebase --abort || true
    exit 1
fi

"$PYTHON_BIN" "$DIR/scripts/daily_chronos.py"

FILES=("exports/chronos_forecasts.json" "exports/chronos_forecasts.js")
if [ -f "$DIR/docs/exports/chronos_forecasts.json" ]; then
    FILES+=("docs/exports/chronos_forecasts.json" "docs/exports/chronos_forecasts.js")
fi

git add "${FILES[@]}"

if git diff --cached --quiet; then
    echo "Nenhuma alteração em ${FILES[*]}; nada para commitar."
    exit 0
fi

git commit -m "chore(chronos): previsões diárias Chronos-2 [03:00 BRT] [skip ci]"

if ! git pull --rebase --autostash origin main; then
    echo "ERRO: conflito ao sincronizar com origin/main; abortando rebase."
    git rebase --abort || true
    exit 1
fi

git push origin main
echo "=== [$(date -Iseconds)] Chronos-2 concluído e enviado ao Git ==="
