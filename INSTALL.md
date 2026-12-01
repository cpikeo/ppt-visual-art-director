pip install -r requirements.txt && npm ci && npx playwright install chromium
npm run doctor        # 0 = OK；4 = 环境 UNVERIFIED（Linux 缺系统库：npx playwright install --with-deps chromium）
node scripts/release.mjs deck.html --out dist/NAME [--vector-pdf]
