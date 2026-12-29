# AGENTS.md: läs detta först

Beständigt projektminne för AI-agenter som arbetar i det här repot. Du har inget minne mellan sessioner. Den här filen är minnet. Läs den innan du rör en enda fil.

**Håll den uppdaterad.** Lär du dig något som en framtida session skulle slösa tid på att återupptäcka, skriv in det under "Minor som kostat tid" innan du rapporterar klart.

---

## De fyra dokumenten

| Fil | Innehåll | Ensam sanning om |
|---|---|---|
| `CONTEXT.md` | Vad produkten är, domänmodell, arkitektur, konventioner, säkerhetsläge | domänen |
| `BACKLOG.md` | Vad som är byggt och vad som är kvar, prioritetsmärkt | arbetet |
| `HANDOFF.md` | Mål, nästa steg, blockerare | läget just nu |
| `AGENTS.md` | Den här filen: hårda regler, minor som kostat tid, verifiering | hur man arbetar här |

**Läs `CONTEXT.md` innan du rör kod.** Datamodellen, rutterna och konventionerna står där och står bara där. Upprepa dem inte här, det var precis så båda filerna hann bli fel samtidigt.

Versalerna är ett krav: cockpiten (`elwyndash.buildapp.se`) hämtar exakt `HANDOFF.md`, `CONTEXT.md` och `BACKLOG.md`, och GitHubs API är skiftlägeskänsligt. Döp dem inte till gemener.

De allmänna reglerna (repodokumenten och `reviewedAt`, strikt TypeScript, svenska konventioner utan tankstreck, inga ögonblicksdokument som `AUDIT.md`) står i `C:\dev\CLAUDE.md` och upprepas inte här.

## Hårda regler

1. **`src/db/seedData.ts` är genererad. Redigera den aldrig för hand.** Den innehåller alla verkliga träningspass. Kör `python scripts/generate-seed.py` om den ska byggas om.
2. **Radera eller skriv aldrig om historisk träningsdata.** Inte i seed, inte i IndexedDB, inte i en migrering. Additivt eller inget.
3. **Excel-filen `C:\dev\Styrkepass v2.xlsx` öppnas bara för läsning.** Aldrig skrivning.
4. Ingen `any`. `npm run build` måste gå igenom.
5. Svenskt gränssnitt, se `CONTEXT.md`.
6. **Minsta ändring som helt löser uppgiften, inga refaktoreringar på vägen.** Claude Code och Mistral arbetar ibland i samma arbetsträd (se Flera agenter i samma repo), och en refaktorering utanför uppgiften krockar med deras okommitterade ändringar. Är refaktoreringen själva uppgiften gäller regeln inte.
7. **Återställ aldrig en fil du blivit tillsagd att inte röra.** Ligger det okommitterade ändringar där är de någon annans pågående arbete. Lämna dem. Se nedan.

## Minor som kostat tid

- **Tillgångar i `public/` måste använda bas-URL:en.** `<use href="/icons.svg#x">` ger 404, appen ligger under `/beefcake/`. Använd `icon()` från `src/icons.ts`, som bygger sökvägen ur `import.meta.env.BASE_URL`. Gäller allt i `public/`.
- **`src/index.css` var Vite-mallens starter-CSS** och styrde hela layouten via `#app { width: 1126px; text-align: center }`. Raderad. Återinför den inte.
- **Seeden körs bara i en tom databas.** `syncSeed` var additiv vid varje uppstart (för att befintliga installationer skulle få ny seeddata), men med D1 som sanningskälla återupplivade den varje raderat seedpass vid nästa laddning. Sedan 2026-09-01 seedar den bara en tom databas; ny seeddata sprids via D1. Matcha aldrig på `seed-N`-id, sekvensen numreras om så fort en övning tillkommer i källan.
- **Excel-arket har en tom mall längst ned i bladet** med `set = 0` och `=TODAY()` som datum, och den ligger i kolumn B medan riktig data ligger i kolumn A. Generatorn kräver datum i kolumn A och hoppar därför över den. Ändra inte det till "första kolumnen med ett datum".
- **Övningsnamn förekommer i olika skiftläge** ("Hantelrodd" och "hantelrodd"). De måste bli en övning, annars splittras historiken. Jämför på `name.trim().toLowerCase()`.
- **`.header` doldes inte när sidebaren infördes**, vilket gav en andra "Beefcake" och dubbel marginal. Döljs nu över 768 px.
- **Excel-import i webbläsaren är borttagen** (commit `410efd1`). `xlsx` 0.18.5 byggde en tom chunk under Vite 8. Återinför den inte. Seedning sker med skript, aldrig i klienten.
- **Chart.js-instanser hör hemma i `useRef`, inte `useState`.** Cleanup-funktioner stänger in gamla state-värden och diagram förstörs då inte.
- **`alert()`, `confirm()` och `prompt()` är förbjudna.** De blockerar hela appen och gör automatiserad testning omöjlig.
- **Ett spökpass finns med flit:** 2025-11-19 "Bröst, axlar & biceps" är en artefakt av `=TODAY()`-drift i arket. Passet är verkligt men fel daterat och finns redan under rätt datum. Patrik har valt att lämna det. Städa inte bort det.
- **`restoreFromLocalStorage()` anropas redan i `syncSeed()`, som körs i `main.tsx` före render.** Lägg aldrig till fler restore-anrop i komponenter, de race:ar med seedningen och dubbel-skriver databasen.
- **Muskelgrupper mappas via `MUSCLE_GROUP_MAP` i dataService.ts** (övningsnamn → grupp). `backfillMuscleGroups()` körs i `syncSeed` och fyller på de som saknas. Övningar utan mapping hamnar som "Övrigt" i statistik.
- **Fyra `syncSeed`-tester faller lokalt om `.env.local` pekar på molnet.** Kör `VITE_BEEFCAKE_API_URL= npx vitest run`, då är allt grönt som i CI (2026-12-29).
- **Verifieringsskärmdumpar i `.playwright-shots/` ska aldrig committas.** Ligger i .gitignore sedan 2026-08-09.
- **`createTemplate` räknar själv ut `order`**, men `updateTemplate` kräver att övningarna redan har `order`. Anropa aldrig `updateTemplate` med `Omit<TemplateExercise, 'order'>[]`.
- **`geist`-npm-paketet fungerar inte i Vite/Preact.** Det är byggt för Next.js och har `next` som peer-dependency. Variant-fonten ligger i `node_modules/geist/dist/fonts/geist-sans/Geist-Variable.woff2` och är vendored till `src/assets/fonts/` med `@font-face` i app.css. Återställ det inte till en Google Fonts-länk, PWA:n ska fungera offline.
- **Button/Card/Stat/EmptyState/Field raderades en gång som "unused"** (`194249a`) och fick återskapas i design-sprinten 2026-08-09. De används av alla sidor nu. En komponent utan importer är inte automatiskt död.
- **Port 5173 är ofta Familjehubbens dev-server.** Starta Beefcake på egen port med `--strictPort` (`VITE_BEEFCAKE_API_URL= npx vite --port 5731 --strictPort --host 127.0.0.1`) och kontrollera att `<title>` är Beefcake innan du litar på en skärmbild: genomlysningen 2026-09-01 fotograferade först en tom sida från fel app. Tom API-URL gör att appen seedar lokalt utan moln.
- **`.playwright-shots/` och `.playwright-mcp/` ignoreras av ESLint** sedan 2026-09-01. Verifieringsskript där gav tolv `no-undef`-fel lokalt fast CI var grön; skripten hör hemma i scratchpad, inte i repot.
- **`PlateCalculatorModal` monteras först när den öppnas.** Den läser `initialWeight` och `initialBarWeight` med `useState`, alltså bara vid första renderingen; en alltid monterad modal visade 60 kg oavsett set.
- **Starta dev-servern för hand innan ett Playwright-skript körs.** Ett skript som själv spawnade `npx vite` hängde i fem minuter utan att porten någonsin svarade (2026-09-01); med servern startad separat (`VITE_BEEFCAKE_API_URL= npx vite --port 5731 --strictPort --host 127.0.0.1`) och skriptet som bara kontrollerar att `/beefcake/` ger 200 tog hela rundan under två minuter.
- **Vite vägrar starta en andra dev-server i samma mapp** ("Found another Vite dev process"). Behövs en med och en utan moln samtidigt: ge den andra `--bypass-lock` och egen port (2026-12-29).
- **Firebase-SDK:n importeras från gstatic med `import(/* @vite-ignore */ url)`.** Utan kommentaren försöker Vite lösa URL:en vid bygget. Typerna är handskrivna i `authService.ts` och täcker bara det som anropas; lägg till där när en ny SDK-funktion behövs, dra inte in `firebase` från npm.
- **Tvåklientstestet mockar `authService`** (`vi.mock`, låtsastoken) och seedar klient A med `syncSeed(true)`: seeden är avstängd så fort moln är konfigurerat.
- **WebKit i Playwright på Windows skriver IndexedDB mycket långsamt.** 4 000 `put` i en transaktion tog 61 s mot 0,4 s i Chromium (2026-11-25), lika långsamt med och utan `await` per `put`, så seeden utan moln tar cirka 30 s innan appen renderas. Ge WebKit-skript minst 150 s väntetid på första laddningen; det säger inget om en riktig iPhone. WebKit-bygget där saknar också datumväljare (`type="date"` blir text) och `Notification`.
- **Wrangler kan försöka skriva logg utanför arbetsytan och ge `EPERM` i sandbox.** Sätt `WRANGLER_LOG_PATH` till en tillfällig fil i repot för kontroller, till exempel `.wrangler-verify.log`, och ta bort filen efteråt. Ett tillfälligt D1-fel `7403` har lösts genom `wrangler whoami` och omedelbar retry.
- **Övningskort i `LogSession` har listpositionen som React-nyckel**, inte `exerciseId`: ett nytt övningsnamn har ett tillfälligt id tills passet sparas.
- **Playwright-MCP:n sparar bara skärmbilder inne i repot** (tillåtna rötter: repot och `.playwright-mcp/`). Ge filnamnet `.playwright-mcp/x.png`, som är gitignorerat; ett bart filnamn hamnar i repots rot och riskerar att committas, scratchpad-sökvägar nekas.
- **`src/data/exerciseDb.json` är genererad**, aldrig handredigerad. Bygg om med `python scripts/generate-exercise-db.py` (skriver även `exerciseDbSteps.json`; miniatyrerna i `public/exdb` med `scripts/generate-exercise-thumbs.py`) och uppdatera `EXERCISE_DB_COMMIT` i `src/lib/exerciseDb.ts` till samma commit, annars pekar bilderna på en annan version än texten.
- **Direktnavigering till `/log` ska vara tom.** Ladda bara program via ett uttryckligt `?template=`, tidigare pass via `?from=` eller ett sparat utkast med minst ett set. "Nästa pass" är ett förslag på Hem, inte ett automatiskt startat pass.
- **Lokalt läge utan moln är inte inloggat.** `useIsGuest()` är falsk där, eftersom gästkontexten bara sätts med moln. Villkor för Cartman måste också kräva `isCloudSyncConfigured()`, annars visas figuren lokalt för oinloggade.
- **`Field` kopplar sin etikett bara till en input/select/textarea på översta nivån** (sedan 2026-11-04). Ligger kontrollen inuti en `div` måste den ha egen `aria-label`, annars saknar den namn. Text på hel `--accent`- eller `--warning`-yta ska ha `--on-accent-text`, inte `--on-accent` eller `#fff`: i mörkt läge är accenten för ljus för vitt.
- **`getByLabel('Kg')` i Playwright träffar också Föregående-cellen** (aria-label "27,5 kg × 10"), som är dold på telefon, och väntar då förgäves. Använd `{ exact: true }`. Ett program med platå öppnar "Vill du höja?" och fångar klicken: stäng den med "Nä, jag fiser på som vanligt" först.
- **Inloggat läge går att köra lokalt utan konto** (2026-12-02): `npx wrangler dev --local --port N --persist-to <mapp utanför repot> --var AUTH_MODE:dev --var FRONTEND_ORIGINS:http://127.0.0.1:M` ger den riktiga Workern mot lokal D1 (kör `wrangler d1 migrations apply beefcake --local --persist-to` samma mapp först), Vite startas med `VITE_BEEFCAKE_API_URL=http://127.0.0.1:N`, och Playwright svarar på gstatic-adresserna `firebase-app.js` och `firebase-auth.js` med en påhittad modul (`context.route`, användare med `emailVerified: true`). En körande `wrangler dev` lägger `.wrangler/tmp` i repot, som ESLint läser (57 `no-undef`): kör `npx eslint . --ignore-pattern .wrangler` så länge den är igång.
- **Gästläget med tom databas går att köra lokalt** (2026-12-09): starta Vite med `VITE_BEEFCAKE_API_URL` mot en port där inget lyssnar och svara på `firebase-app.js` och `firebase-auth.js` med en påhittad modul vars `onAuthStateChanged` ger `null`. Det är första besöket live; utan API-URL seedar appen alla riktiga pass och inget tomt läge syns. Samma modul med en användare med `emailVerified: true` och en `route` som aldrig svarar visar hur appen beter sig på ett nät som hänger.
- **`Button href="/x"` är en wouter-`Link` inne i appens router** (sedan 2026-12-12) och en vanlig länk utanför den (`LoginGate`). Förut var den alltid en vanlig länk och laddade om hela appen. En `Button` med `href` kör inte `onClick`.
- **`npm test` markerar `src/services/__snapshots__/dataService.stats.test.ts.snap` som ändrad** i en checkout med `core.autocrlf=true`: vitest skriver om filen med LF, innehållet är detsamma (`git diff` tomt). Återställ den med `git checkout --` före commit (2026-12-09).
- **Mät inte direkt efter att ett Playwright-skript ändrat fönsterbredden.** Fält har CSS-övergångar, så `font-size` och bredd är fortfarande den gamla brytpunktens; vänta 500 ms (2026-12-23, gav två felaktiga mätningar).
- **Firebase-SDK:n i ett vitest:** `vi.mock` med hela gstatic-adressen fungerar, `vi.doMock` inne i testet gör det inte (2026-12-23). Mönstret står i `src/services/authService.test.ts`.

## Flera agenter i samma repo

Claude Code och Mistral arbetar ibland parallellt i samma arbetsträd. Får du en filgräns i uppgiften gäller den strikt:

- Öppna, ändra eller formatera **inte** filer utanför din lista.
- **Återställ dem inte heller.** `git checkout` eller `git restore` på en fil utanför din lista raderar någon annans pågående arbete. Det har redan hänt två gånger.
- Behöver uppgiften en ändring utanför din gräns: stanna och rapportera i stället för att göra den.
- Committa verifierade, sammanhängande ändringar som lokal återställningspunkt. Följ den globala regeln i `C:\dev\CLAUDE.md` för push och deploy, och stagea aldrig orelaterade ändringar.

## Så verifierar du

```
npm run build     # måste ge exit 0, inga TS-fel
npm run dev       # http://localhost:5173/beefcake/
```

Utan `VITE_BEEFCAKE_API_URL` finns ingen inloggningsgrind: appen seedar lokalt och öppnar direkt. Med moln krävs ett Firebase-konto med bekräftad adress.

Rör ändringen gränssnittet: gå, när den är klar, igenom alla rutter på 390 px, 768 px, 1200 px och 1600 px: `/beefcake/`, `/log`, `/templates`, `/stats`, `/settings`. Konsolen ska vara ren, ingen vågrät scroll på 390 px, alla tryckytor på mobil minst 44 × 44 px.

Databasen kan nollställas i DevTools under Application, IndexedDB, radera `beefcake-db`. Appen seedar om sig automatiskt vid omladdning.

## Så rapporterar du

Vilka filer du ändrade, vad du gjorde per uppgift, utfallet av `npm run build`, och allt du hittade men inte kunde åtgärda innanför din filgräns. Det sista är värdefullt, hoppa inte över det.

<!-- REPOWISE_DISTILL:START — Do not edit below this line. Auto-generated by Repowise. -->
### Output Distillation

- Prefer `repowise distill <cmd>` for noisy commands — test runs, builds, `git status`/`log`/`diff`, searches, file listings. It runs the command unchanged (exit code preserved) and prints a compact, errors-first rendering; every error line survives.
- Output may contain a marker like `[repowise#a1b2c3d4e5f6: 230 lines omitted (~6.1k tokens); restore: repowise expand a1b2c3d4e5f6]`. The omitted content is fully preserved — run `repowise expand <ref>` to retrieve it, or `repowise expand <ref> -q <regex>` for just the matching lines.
- Never re-run a command to see omitted output; expand the marker instead.
- For structure-level questions about a large indexed file ("what's in here", "which function handles X"), `get_context(["path"], include=["skeleton"])` returns the file with bodies elided — every signature plus the bodies of the most central symbols — at a fraction of the cost of a full Read.
<!-- REPOWISE_DISTILL:END -->
