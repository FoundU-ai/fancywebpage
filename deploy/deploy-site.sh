#!/usr/bin/env bash
# 官网 founduai.com 发布（唯一入口）：build:site → host foundu 的 /srv/foundu/landing
set -euo pipefail

cd "$(dirname "$0")/.."
HOST="${FOUNDU_SITE_HOST:-foundu}"
DOCROOT="/srv/foundu/landing"
BKROOT="/srv/foundu/landing-backups"
TS="$(date +%Y%m%d-%H%M%S)"
STAGE="/tmp/fancy-site-deploy"

echo "[1/4] build:site"
npm run build:site

echo "[2/4] upload → $HOST:$STAGE"
ssh "$HOST" "rm -rf $STAGE && mkdir -p $STAGE"
rsync -az dist/ "$HOST:$STAGE/"

echo "[3/4] backup + install"
ssh "$HOST" "sudo mkdir -p $BKROOT/$TS && sudo cp -a $DOCROOT/index.html $BKROOT/$TS/index.html"
ssh "$HOST" "sudo install -o www-data -g www-data -m 644 $STAGE/index.html $DOCROOT/index.html \
  && sudo mkdir -p $DOCROOT/assets $DOCROOT/data $DOCROOT/fonts \
  && sudo cp -a $STAGE/assets/. $DOCROOT/assets/ \
  && sudo cp -a $STAGE/data/. $DOCROOT/data/ \
  && sudo cp -a $STAGE/fonts/. $DOCROOT/fonts/ \
  && sudo install -o www-data -g www-data -m 644 $STAGE/brand-144.png $DOCROOT/brand-144.png \
  && sudo install -o www-data -g www-data -m 644 $STAGE/logo.png $DOCROOT/logo.png \
  && sudo install -o www-data -g www-data -m 644 $STAGE/ball-map.webp $DOCROOT/ball-map.webp \
  && sudo chown -R www-data:www-data $DOCROOT/assets $DOCROOT/data $DOCROOT/fonts"

echo "[4/4] verify"
curl -fsS -m 15 "https://founduai.com/?cb=$TS" | grep -q '<title>FoundU.ai'
for p in $(grep -oE 'assets/[A-Za-z0-9_.-]+\.(js|css)' dist/index.html); do
  test "$(curl -s -o /dev/null -w '%{http_code}' "https://founduai.com/$p")" = 200
done
echo "deployed $(git rev-parse --short HEAD) at $TS"
