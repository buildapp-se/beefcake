# Beefcake — kontext

Personlig träningslogg för styrketräning, ersätter ett Excel-ark. Svenskt gränssnitt, bara kilo. Två användare i praktiken: Patrik på dator, hans tjej på mobil. D1 är sanningskälla och IndexedDB är lokal cache.

Live på https://buildapp.se/beefcake/ (GitHub Pages i orgen `buildapp-se`, bas-sökväg `/beefcake/`). Push till `master` bygger och deployar. Server-API:t är deployat som `https://beefcake-api.buildapp.se` (samma namnmönster som `recept-api`) och använder D1 bakom Firebase-inloggning. Flyttat från orgutveckling.se 2026-09-04.

**Den här filen äger domänmodellen och konventionerna.** Upprepa dem inte i andra filer, länka hit. `AGENTS.md` beskriver hur man arbetar i repot, `BACKLOG.md` vad som är kvar, `HANDOFF.md` var arbetet står just nu.

## Kärnuppgiften

> Öppna appen, välj dagens pass, se vad du lyfte förra gången, justera vikterna, spara. Sedan se att du blir starkare.

## Begrepp

- **Exercise** är en övning i katalogen. Har id, så ett namnbyte inte splittrar historiken.
- **Template** är ett färdigt pass: namn plus lista av övningar med standardvärden.
- **Session** är ett genomfört pass: datum, mall, och per övning de set som faktiskt kördes.
- **ExerciseHistory** är en denormaliserad kopia av passens övningar. Det är den statistiken läser.

Ordet **mall** används både om övningsprogram och passtyp i gränssnittet. Det är känt otydligt, se `BACKLOG.md`.

## Datamodell

Sju object stores i IndexedDB `beefcake-db` (version 4 sedan 2026-09-01). Typerna bor i `src/db/schema.ts` och återexporteras via `src/models/index.ts`.

```ts
SetEntry         { sets, reps, weight, rpe? }
ExerciseKind     'weight' | 'bodyweight' | 'time' | 'distance'
Exercise         { id, name, kind?, muscleGroup?, equipment?, progression?: { holdAt?, next?: { weight, reps } }, barWeight?, restSeconds?, perSide?, goal?: { weight, reps, since }, createdAt }
TemplateExercise { exerciseId, defaultSetEntry: SetEntry, order, supersetWith? (exerciseId) }
Template         { id, name, exercises: TemplateExercise[], updatedAt }
SessionExercise  { exerciseId, exerciseName, setEntries: SetEntry[], order, notes? }
Session          { id, date (YYYY-MM-DD), templateId, templateName, exercises: SessionExercise[], createdAt, cardio?: CardioEntry, durationMinutes?, level? }
CardioEntry      { minutes, km?, notes? }
ExerciseHistory  { id, date, exerciseId, exerciseName, setEntries: SetEntry[], volume, sessionId }
ActiveSetEntry   SetEntry plus { completed?, type?: 'normal'|'warmup'|'drop'|'failure' }; `calibration?` bor på SetEntry sedan 2026-10-11, `warmup?` sedan 2026-12-23
ActiveExercise   { exerciseId, exerciseName, setEntries: ActiveSetEntry[], order, notes?, supersetWithNext? }
ActiveWorkout    { id, date, templateId, templateName, exercises: ActiveExercise[], startTime, updatedAt, dayLoad?, partner? }
BodyWeight       { date (YYYY-MM-DD, nyckel), kg }
```

`bodyWeight` är kroppsvikten: ett värde per dag med datumet som nyckel, kilo med en decimal, samma datum skriver över. Matas in i Inställningar, ritas i Statistik när minst två värden finns. Ingen historik före 2026-09-01 och ingen migrering.

**Egna val per övning** (sedan 2026-12-02): `Exercise.barWeight` (egen stångvikt i kg, damstång 15 eller trap bar 25, går före utrustningens stång i `barWeightFor`) och `Exercise.restSeconds` (egen vilotid, vilotimern startar med den i stället för enhetens snabbval). Båda sparas med `saveExerciseSettings` i `dataService.ts`, samma väg som `progression`: på övningen, alltså med i snapshoten och i gästläget; ett val som tas bort raderar fältet. Stångvikten väljs i plattkalkylatorn (tre knappar och fältet "Annan stångvikt i kg", 1 till 100; samma som utrustningens stång sparas inte), vilotiden under "Fler val" på övningskortet (1 till 5 min eller Standard). `validateSnapshot` kräver tal i båda.

**Ensidiga övningar** (sedan 2026-12-23): `Exercise.perSide`, slås på per övning med "Räkna reps per sida" under Fler val i loggvyn, samma väg som ovan. Reps gäller då en sida och volymen dubblas överallt, även för gamla pass: `ExerciseHistory.volume` sparas alltid **utan** dubbling och räknas upp vid läsning (`historyVolume` och `exercisesVolume` i `src/lib/volume.ts`), så ingen sparad rad skrivs om och valet går att ta tillbaka. Raderna från `getExerciseHistory` bär den uppräknade volymen och får aldrig skrivas tillbaka. Antal set per muskelgrupp, rekord i vikt och 1RM påverkas inte. Inget namn är förvalt som ensidigt.

**Passöversikten** (sedan 2026-12-02): Slutför öppnar det sparade passet, `/history/:id?klart=1`, med kortet "Passet är sparat" överst: volymen mot förra gången samma program kördes (namnet, inte för Fritt pass), passets nya rekord (samma regel som PR-märket, första gången en övning körs är inget rekord), läget i kedjan och passets ungefärliga längd. Reglerna bor i `src/lib/sessionSummary.ts`. `Session.durationMinutes` är tiden från utkastets `startTime` till Slutför, sparad bara när passet är daterat i dag och tiden är 1 till 360 minuter. Utan `?klart=1` visas inget kort.

`setEntries` är en lista, så olika vikt eller reps per set fungerar. `Legacy*`-typerna och `migrate*`-funktionerna i `src/models/` konverterar gammal seed-struktur och får inte tas bort så länge `seedData.ts` har den gamla formen.

`activeWorkout` töms i samma transaktion som passet sparas, och `rebindDraft` pekar om dess övningar och program på namn när kontots data bytt id under det. Den håller **ett** påbörjat pass, sparat vid varje ändring i loggvyn **så snart minst ett set finns** (sedan 2026-09-04). Förvalda övningar utan set är en startpunkt, inte ett utkast: de lämnar inget spår, annars blev varje öppning av loggvyn ett "pågående pass" på Hem. Det är utkastet, inte ett pass: det blir en `Session` först när passet slutförs, och rensas då.

**Skydd för det pågående passet** (2026-12-28): varje ändring skrivs först synkront till localStorage (`src/lib/draftBackup.ts`) och sedan till IndexedDB. Kopian gäller bara om utkastet finns i IndexedDB med samma `startTime` och är äldre, så ett slutfört pass aldrig kommer tillbaka av sig självt. Den töms vid slutfört eller avbrutet pass, utloggning och kontobyte. `focus` i utkastet är setet på tur, och passet öppnas där. `createSession` flyttar utkastet till posten `'finished'` i samma store, och `reopenSession` gör passet pågående igen inom tolv timmar (raderar passet och dess historik, så det loggas en gång). Det sparade passet ligger då kvar i `'finished'` och `clearActiveWorkout` lägger tillbaka det, så Avbryt eller utloggning kostar bara ändringarna; `replaced` där håller det borta vid en hopslagning med kontot. Samma pass i två flikar följs åt genom `storage`-händelsen (`draftFromOtherTab`), och en flik får inte skriva över ett annat pågående pass (`isDraftTakenElsewhere`). Vilans sluttid ligger kvar tills raden stängs, högst tre timmar efter att den gått ut, och en pausad vila har en egen nyckel.

**Flödet i loggvyn** (sedan 2026-12-22, ur försöket `C:\dev\beefcake-next`, reglerna i `src/lib/dayPlan.ts`):

- **Seten är ifyllda från start** (ersätter noll set). Ordning: förra gången i samma program, programmets egna vikter, förra gången i ett annat program. Listan är en startpunkt tills något ändras (`pristineRef`) och lämnar då inget utkast; Slutför på ett orört pass frågar först.
- **Panelen** (`SetDock`) verkar på setet på tur och ligger fast: ovanför menyn på telefon, i sidokolumnen på dator. Vilans knappar ligger i panelens översta rad på telefon. "+ Set" får aldrig flytta sig.
- **Den stora vilan** (sedan 2026-12-29, stående telefon: högst 767 px bred och minst 560 px hög): Klar täcker allt ovanför panelen med klockan, "Härnäst" (eller "Nästa övning") med vikt och plattor, och "Nyss" med −1 och +1 som bara rättar setet du nyss bockade. När tiden är ute blir ytan ljus och säger "Kör!". "Visa listan" stänger den för den här vilan, klockan i panelen öppnar den igen, och nästa vila öppnas stor. Efter ett testset öppnas den inte (resultatet står på kortet), inte heller för en vila som gick ut medan appen var borta eller när passet inte går att spara (varningen står i listan), när frågan "Du har ett pågående pass" väntar på svar eller när övningen på tur saknar set. Klar svarar inte på ett andra tryck inom 0,35 sekunder: listan där ett extra bockat set syns är dold. Reglerna bor i `src/lib/restView.ts`: "Nyss" glöms så fort listan ändrar form, så rättningen aldrig träffar fel set. `RestTimer` är fortfarande en enda timer. Stängs av under Inställningar, Logga pass (`bigRest`, per enhet). Ingen övningsbild, enligt beslutet 2026-09-13 under Övningsdatabasen.
- **"Ändra alla set"** är på från början och sparas per enhet: vikt eller reps gäller övningens alla obockade arbetsset, aldrig klara set, uppvärmning eller testset. Blev olika set lika visas Ångra.
- **Vikter i dag:** steg om 5 och 10 % (`LoadStepper`, `stepLoad`), från −50 till +20 %. Varje tryck läggs på det förra, räknat i procent av den vanliga vikten: −10 och −10 är −20 % (sedan 2026-12-29, ersätter fasta val där ett nytt tryck bytte ut det förra). Överst gäller stegen hela passet och skriver över övningarnas egna, i varje kort bara övningen (`load` på utkastets övning, annars passets `dayLoad`). Står alla övningar på samma nivå blir det passets. Döljs i kortet när övningen bara är kroppen. Räknas från `ActiveSetEntry.base`, avrundat till en vikt som går att lasta, så lätta vikter kan stå still ett steg; en vikt satt för hand saknar `base` och rörs inte. En enskild sänkt övning räknas som en vikt satt för hand: nästa pass börjar där. Ett lättare pass sparas med `Session.level`, nästa pass fortsätter där och Vanligt ger de gamla vikterna.
- **Uppehåll:** 14, 28 eller 56 dagar sedan programmet kördes föreslår 10, 20 eller 30 % lättare, på Hem och i loggvyn (egna gränser utan källa). "Vill du höja?" ställs inte då, inte heller i ett återupptaget pass eller vid Kör igen.
- **RPE, uppvärmning och settyper** är av från början (den stora vilan är på) och ändras under Inställningar, Logga pass (`logSettings.ts`, per enhet). Sparade värden rörs inte.
- **Uppvärmning** sparas med `warmup: true` (`savedSet` i `dayPlan.ts`, sedan 2026-12-23). `expandedWorkSets` tar bort den, så nästa pass, Förra-kolumnen och programmets förval börjar på arbetsseten. Volym och hårda set räknar den fortfarande. Äldre pass saknar märket.
- **Byta program i listan** med ett pågående pass (samma regel som utkastet: en orörd förifylld lista räknas inte) frågar först.
- **PR-märket** visas inte första gången en övning körs (`getExerciseRecords` ger null utan historik), samma regel som passöversikten.
- **Slå dig själv** (sedan 2026-12-29, `src/lib/beatTarget.ts`): panelens rad under setets nummer säger vad som krävs, till exempel "11 reps slår ditt bästa på 12 veckor". Bästa är flest reps på vikten eller tyngre under 84 dagar före passets datum (eget val), och att slå är alltid fler reps, aldrig lika många. Målet visas från tre reps bort, en vikt som är tyngst i fönstret får egen text, och slaget i dag står kvar utan att målet höjs, också när samma övning ligger på två kort. En vikt under 80 % av den lättaste jämförbara i fönstret är tyst (eget val, `NEAR`): 20 kg × 13 slår inte 60 kg × 12. "Någonsin" jämför med alla pass, också senare. Setet får märket "Bäst" (PR går före), raden tänds i åtta sekunder och översikten har raden "Bäst på 12 veckor". Tyst för uppvärmning, testset, tid, distans, 0 kg på en viktövning, inget pass i fönstret och ett lättare pass. Kroppsviktsövningar säger aldrig "någonsin" (Excel har kroppsvikten som vikt). Bara läsning: inget sparas, inte ens i utkastet. Raden har fast höjd också när den är tom. Panelens höjd mäts i `SetDock` till `--dock-h`, som vilan och skrollmarginalen räknar från.
- **Övningar** läggs till och byts i `ExercisePicker`: mest tränade senaste kvartalet först, sök, eller skapa ny.

Loggvyn öppnas tom när användaren går direkt till `/log`. Ett program laddas bara genom ett uttryckligt `?template=`, ett tidigare pass genom `?from=`, eller ett faktiskt utkast med minst ett set. Hem-kortet "Nästa pass" använder `src/lib/nextPrograms.ts`: de tre senast körda programmen visas med det som väntat längst först, men förvalet förs aldrig över till loggvyn utan ett klick.

Volym räknas alltid genom `src/lib/volume.ts`. Vikt 0 betyder kroppsvikt eller kondition och ger volym 0. Skriv aldrig `sets * reps * weight` på nytt ställe.

**Skriv aldrig till `sessions` direkt.** `createSession`, `updateSession` och `deleteSession` håller ihop passet och dess historikrader i en transaktion. Skriver du ett pass utan att skriva om historiken blir graferna tyst fel. Undantaget är `createCardioSession`: ett cardiopass har inga övningar och därför inga historikrader.

**Cardio** (sedan 2026-10-22): promenad, löpning eller annat är ett `Session` med `templateId: 'cardio'`, aktiviteten som `templateName`, tom `exercises` och fältet `cardio` (minuter, km valfritt med decimalkomma, anteckning). Därför syns det i kalender, historik och synk utan egen samling; `validateSnapshot` kontrollerar fältet och Workern behövde ingen ändring. Loggas på `/cardio` (`LogCardio.tsx`, `?date=` förväljer datum, `?id=` redigerar), nås från "Cardio" på Hem och "Logga cardio i stället" i en tom loggvy. Grön etikett i kalendern (`--cardio`), grön dag när dagen bara har cardio, "45 min · 3,2 km" i stället för övningar och kg. Hålls utanför "Nästa pass". Statistikens antal pass räknar med cardio. Testas med `session.cardio`, aldrig på `templateId`.

**Superset** (sedan 2026-10-22, Patriks beställning, ersätter "Bygg inte"): `ActiveExercise.supersetWithNext` kopplar en övning till den under, en obruten följd är en grupp. Ett bockat arbetsset bockar samma arbetsset (i ordning bland arbetsseten) i hela gruppen; uppvärmning och testset bockas för sig. Gruppen fälls ihop först när alla dess set är klara. Kopplas med "+ Superset" mellan två kort i loggvyn och lossas med "Koppla loss" i remsan. Valt program minns kopplingen som `TemplateExercise.supersetWith` (partnerns id), som bara gäller när partnern står direkt under; programredigeraren och "Spara som nytt program" bevarar den. En flyttad övning lämnar sitt superset och bryter det den passerar. Regeln bor i `src/lib/superset.ts`. Sparade pass bär inte kopplingen.

**Snabbloggning** (sedan 2026-12-29): ett styrkepass i efterhand på `/snabb` (`QuickLog.tsx`, `?date=` förväljer datum), en rad per övning med set, reps och kg. Programmet på tur är förvalt och raderna fylls från förra gången (`quickSet` i `dayPlan.ts`: första setets vikt, lägsta antalet reps, så en orörd rad inte lovar mer än du gjorde). Urbockad övning sparas inte. Passet blir ett vanligt `Session` med ett set per rad, utan `durationMinutes`. `createSession` anropas med `keepDraft`, så ett pågående pass ligger kvar. Formuläret har inget utkast: lämnar du sidan börjar det om. Nås från "Snabblogga" på Hem och "Snabblogga i efterhand" i en tom loggvy, som tar med kalenderns datum.

**Snabbloggning av ett pågående pass** (sedan 2026-12-29): "Snabblogga passet" i ⋯-menyn och under Slutför öppnar samma rader i en ruta (`QuickFinish.tsx`, delade rader i `QuickRows.tsx`) och slutför passet som vanligt, med starttid och anteckningar. Alla övningar med set är ibockade, urbockade sparas inte. `quickSets` skriver bara de tal som ändrats på raden, så ifyllda set behåller egna reps, RPE och uppvärmning; skiljer sig seten visas de under raden. Stängs rutan är passet orört. Med ett pågående pass visar `/snabb` en genväg hit (`/log?snabb=1`).

**Träna två** (sedan 2026-12-30): två personer, en stång, en telefon. "Träna två" i loggvyns datumrad och i ⋯-menyn frågar efter namn och partnerns set, reps och vikt per övning (`PartnerDialog.tsx`). En tom vikt på en viktövning spärrar, 0 går att skriva.
- Efter ditt Klar på ett arbetsset är partnern på tur (`PartnerTurn.tsx`): överst i den stora vilan, annars som ett kort överst i listan. "<Namn> klar" räknar setet. Går du vidare utan det räknas setet inte. Efteråt står det "Din tur", med Ångra tills du bockar nästa. Klar i panelen är då bara en kontur. Tar vilan slut på partnerns tur står det 0:00, inte "Kör!".
- Har partnern fler set än du fortsätter turen efter ditt sista, tills du börjar på nästa övning. Uppvärmning ger ingen tur. Reglerna: `src/lib/partner.ts`, räknade per övning och inte per kort.
- **Skivorna** (`pairPlates`): den lättare vikten lastas som vanligt och den tyngre är samma skivor plus skillnaden, så bara skillnaden flyttas ("Ta av 10 per sida"). Hela laddningen står alltid bredvid. Efter en omladdning, eller med två stänger i ett superset, visas bara laddningen. Plattraden i kortet följer samma regel.
- En vald partner gör listan till ett pågående pass även innan något set är bockat, så vikterna överlever omladdning och programbyte frågar först.
- **Partnerns set rör aldrig ditt pass, historiken, statistiken, snapshoten eller exporten.** De ligger i `ActiveWorkout.partner`, följer utkastet till `finished` och visas på passets sida tills nästa pass slutförs. Namn och senaste vikter ligger i `settings` under `training-partner` med kontots `owner-uid`, som `own-face`, och töms vid utloggning.
- **Länken** (`src/lib/handover.ts`): "Skicka till <Namn>" delar `/snabb#pass=...`. Passet ligger i fragmentet, som inte skickas till servern, och bär inget personnamn. Mottagaren granskar och sparar själv. Innehållet valideras som främmande indata.
- Ingen social funktion i den mening "Bygg inte" avser: inget flöde, inga profiler, ingen vänlista, inga delade program och inget på servern för paret. Det är två personer vid samma stång, och en persons egna set som lämnas till den personen.
- Inte provat på en riktig telefon. På iPhone kan länken öppnas i Safari med annan lagring än appen på hemskärmen, och då behövs en inloggning där först.

## Data och seed

- **All träningsdata är verklig**, från 2024 till 2026-07-28. Radera eller skriv aldrig om historisk data, varken i seed, i IndexedDB eller i en migrering. Additivt eller inget.
- `src/db/seedData.ts` är **genererad**, aldrig handredigerad. Bygg om med `python scripts/generate-seed.py`.
- Källan är `C:\dev\Styrkepass v2.xlsx` och den öppnas **bara för läsning**.
- `syncSeed()` seedar bara en tom databas **utan moln** (`seedEmpty` är `!isCloudSyncConfigured()`, sedan 2026-09-02). I produktion startar en ny användare tom: Patriks historik ligger redan i D1 under hans adress, och ett andra konto ska inte få hans pass. Seeden var additiv vid varje uppstart fram till 2026-09-01, men med D1 som sanningskälla kom varje raderat seedpass tillbaka. Ny seeddata läses in via en tömd lokal klient med moln avstängt och sprids sedan via D1. Matchningen inne i seeden är kvar: pass på `(datum, passnamn)`, övningar på gemener, aldrig på `seed-N`-id.
- Ett spökpass 2025-11-19 "Bröst, axlar & biceps" finns med flit, en artefakt av `=TODAY()`-drift i arket. Städa inte bort det.
- Seeden innehåller 33 övningar, 9 mallar och 418 pass. Mallen med namnet `undefined` filtreras bort i `syncSeed`, så åtta laddas.

## Lagring och nödräddning

D1 lagrar versionsnumrerade snapshots per **e-postadress** (Firebase-kontots bekräftade adress, gemener) och är sanningskälla. Två konton är två helt skilda spår i samma tabell, inget delas. Klienten hämtar serverns snapshot **efter inloggningen**: `LoginGate` kör `syncSeed()` när Firebase gett en bekräftad användare (sedan 2026-09-04; att hämta i `main.tsx` före render gav "Du är inte inloggad" och en tom app). Sedan 2026-10-10 väntar appen inte på svaret när enheten redan bär kontots data (`owner-uid` är användarens uid): den visas direkt ur IndexedDB och D1 läses i bakgrunden, en enda GET i samma kö som sparningarna (`loadSnapshotFromCloud`). Har servern samma revision och samma innehåll skrivs inget om. Har en annan enhet sparat ersätts det lokala och `LoginGate` monterar om appen (`dataVersion`) så sidorna läser om; ett pågående pass ligger i `activeWorkout` och överlever. Sparas något lokalt medan servern svarar skrivs det inte över, sparningens egen synk visar då konflikten. Ny enhet, kontobyte och gästsammanslagning visar "Hämtar dina pass…" och väntar som förut. Misslyckas hämtningen släpps appen in bara om det lokala är kontots eget, gästens eller tomt (`mayShowLocalData`); bär enheten ett annat kontos pass, med märke eller äldre utan, visas ett fel med "Försök igen" (OWASP 2026-11-24). **Osynkat kastas aldrig (beslut 2026-12-23):** är serverns revision den enheten känner till laddas det lokala upp vid start, har en annan enhet sparat slås de ihop med `mergeGuestIntoAccount` och laddas upp. `synced-snapshot` i `settings` är en SHA-256 av det kontot senast bekräftade (aldrig innehållet); under ett kontobyte är `owner-uid` `switching`, som inget konto matchar; skiljer sig det lokala finns något osynkat. `uploading-snapshot` är samma sorts märke för en uppladdning som väntar på svar: ligger den överst på servern är den enhetens egen, inte en annan enhets. En återställning laddar först upp det osynkade (går det inte avbryts den) och sätter sedan `synced-snapshot` till den bortvalda versionen, så den inte slås ihop men ett pass loggat efteråt gör det. Känd revision läses alltid före det lokala, annars kan två flikar skriva över varandra. Vid krock vinner kontot på samma id, och ett pass raderat på den andra enheten kommer tillbaka. En tömd enhet tömmer inte kontot: då gäller servern. Appen väntar inte heller på Firebase, som läser om användaren över nätet (`accounts:lookup`) innan `onAuthStateChanged` svarar: `LoginGate` läser märket `beefcake-resume-uid` ur localStorage synkront och visar appen i första renderingen. Märket sätts när en bekräftad användares pass ligger på enheten och tas bort när Firebase svarar utloggad. `getIdToken` och `getCurrentUid` väntar på `authStateReady()`, så en sparning före svaret laddas upp under rätt konto i stället för att se ut som en gästs. Utan märke visas "Laddar…" som förut. Utan moln kör `main.tsx` seeden före render som förut. IndexedDB är lokal cache. Efter varje mutation synkar `syncCloudData()` snapshoten till D1. Workern och JSON-importen validerar hela domänmodellen med samma `validateSnapshot()` i `src/lib/importValidation.ts`, inklusive att varje historikrad pekar på ett pass som finns. Snapshoten har fyra obligatoriska samlingar (`templates`, `exercises`, `sessions`, `exerciseHistory`) och `bodyWeight` som **valfri samling**: äldre snapshots i D1 och äldre klienter saknar fältet, då blir det en tom lista i klienten. Workern skiljer på saknat och tomt: skriver en klient en snapshot **utan** `bodyWeight` (fältet är `undefined`) kopierar `writeSnapshot` listan från ägarens senaste revision innan valideringen, så en äldre bundel inte nollar kroppsvikten. En **tom lista** är ett medvetet "raderat" från en ny klient och sparas som den är.

- Varje anrop bär `Authorization: Bearer <Firebase ID-token>` (`getIdToken()` i `authService`, SDK:n förnyar den själv) och skrivning är vanlig JSON-POST. Workern svarar 401 på saknad eller ogiltig token och 403 på obekräftad adress.
- Skrivning kräver senaste revision, så en gammal klient får 409 i stället för att skriva över nyare data. Har servern redan exakt samma innehåll (svaret på förra uppladdningen försvann) tar klienten över revisionen utan konflikt.
- Tak per konto: snapshot högst 2 MB, de 20 senaste revisionerna plus månadens första revision för de senaste 24 månaderna (högst 44 rader, månaden räknas i UTC), 300 skrivningar per dag (snapshots, återställningar, felrapporter och påminnelseinställningen i samma kvot, kontrollerad före kroppen läses; över taket skrivs inget, inte ens räknaren) och kropp på `PUT /api/reminders` högst 1 KB. 401, 403, 409, 413 och 429 loggas som `request_denied`.
- **Tidigare versioner** (sedan 2026-12-02): `GET /api/revisions` listar kontots sparade revisioner (nummer, tid, antal pass, aldrig innehållet) och `POST /api/restore` skriver en vald revision som en ny, med samma revisionslås som en sparning (409) och 404 när revisionen är gallrad. Inget raderas, så en återställning går att ångra. Kortet "Tidigare versioner" i Inställningar (bara inloggad) hämtar listan först på tryck och läser in D1 efter återställningen (`restoreCloudVersion`).
- **Felrapporter** (sedan 2026-12-02): `main.tsx` lyssnar på `error` och `unhandledrejection` och skickar felmeddelande (högst 500 tecken), rutt och byggversion (`VITE_BUILD`, commit i CI) till `POST /api/client-error`. Bara inloggad med moln, högst fem olika meddelanden per sidladdning, aldrig något ur passen, och ett fel i rapporten sväljs. Tabellen `client_errors` (migration 0004) håller de 50 senaste per konto. Läses med `wrangler d1 execute beefcake --remote --command "SELECT created_at, build, route, message FROM client_errors ORDER BY id DESC LIMIT 20"`.
- Synkfel visas beständigt i appen och får inte sväljas av `autoBackup()`. Sedan 2026-12-23 kastar en vanlig sparning inte vid synkfel, eftersom den lokala skrivningen är klar, och sedan 2026-12-26 väntar den inte heller på svaret: `syncCloudData()` lämnar felet till bannern, som försöker igen vid `online` och när appen tas fram. Import, "Radera all data" och utloggning använder `uploadSnapshot()`, som kastar.
- Export och import av JSON är endast manuell nödräddning i Inställningar. Filbackup används aldrig automatiskt.

## PWA och uppdatering

Service workern (Workbox via vite-plugin-pwa) precachar hela bundeln, så appen fungerar offline. `registerType` är `'prompt'` sedan 2026-09-01: en ny version hämtas och installeras i bakgrunden men aktiveras **aldrig av sig själv**. `main.tsx` registrerar med `registerSW` från `virtual:pwa-register`; `onNeedRefresh` anropar `announceUpdate()` i `src/components/UpdateBanner.tsx`, som sparar omladdningsfunktionen (service workern kan bli klar innan appen har renderats) och skickar `beefcake-update-available` på `window`. Bannern "Ny version av Beefcake finns" ligger överst i `<main>` i flödet, ovanför synkfelet, och knappen "Ladda om" kör `updateSW(true)`: service workern får `SKIP_WAITING` och sidan laddas om med nya bundeln. `onOfflineReady` gör ingenting. Mitt i ett pass händer alltså inget förrän användaren själv trycker. Ett aktivt pass ligger i `activeWorkout` och överlever omladdningen.

## Latmask-mejlet

Valfritt per konto (kryssruta i Inställningar under Konto), lagrat i D1-tabellen `reminders` (`owner`, `enabled`, `last_sent`), inte i snapshoten: det är ingen träningsdata. En cron i Workern (`0 17 * * *` UTC, 19:00 sommartid och 18:00 vintertid) går igenom påslagna konton, läser senaste snapshoten och räknar dagar sedan senaste passet i svensk tid (`stockholmToday`). Regeln bor i `server/src/reminders.ts` och delar `MAX_GAP_DAYS` med Cartman: över tre dagars glapp ger ett brev, alltså från dag fyra och sedan **varje dag**: "Nu har du inte tränat på N dagar, din latmask." `last_sent` hindrar dubbelbrev samma dag. Ingen historik alls ger inget brev.

Brevet går via Resend från `latmask@beefcake.buildapp.se` (`server/src/email.ts`), en egen underdomän på buildapp.se som Familjehubben-mönstret: aldrig apexdomänen, och ingen data delas mellan apparna. Innehållet är bara antalet dagar och en länk, inget ur passen. `RESEND_API_KEY` är en Worker-secret; saknas den loggar cronen `reminders_skipped` och skickar inget.

## Beefcake-nivån

Cartman speglar träningskedjan. I full storlek med statustexten bara på Hem (sedan 2026-09-01), på övriga sidor som 40 px avatar i headern, sidebaren och railen. `src/lib/streak.ts` äger regeln, och är det enda stället: ett glapp på över **tre dagar** bryter kedjan och sätter nivå 1, annars stegas nivån upp med kedjans längd (1-3 pass ger 2, 4-9 ger 3, 10-19 ger 4, 20-39 ger 5, 40-79 ger 6, 80 eller fler ger 7; nivå 5 till 7 sedan 2026-10-06: skolbussen, jordgloben, den breda med två jordglober). Takten motsvarar "varannan dag", ungefär fyra pass i veckan. **Cardio håller kedjan vid liv men höjer inte nivån** (Patriks val 2026-10-22): glappet räknas mellan alla träningsdagar, kedjans längd och nivån bara på styrkedagarna; en dag med både styrka och cardio är en styrkedag. Hem och headern delar upp passen genom `streakFromSessions`. Latmask-mejlet räknar alla pass, alltså stoppar en löprunda också brevet. Streak-kortet i Statistik och alla andra läsningar går genom samma funktion. Hel kedja ger en tredje rad (sedan 2026-09-15): dagar från kedjans första pass till och med i dag, och sista dag att träna (senaste passet plus tre dagar, "i dag" eller "i morgon" när den är nära). Märket (avatar plus ordet) länkar till Hem i header, sidebar och rail.

`beefcakeStatusText()` returnerar två rader: nivåns namn och förklaringen. Radbrytningen är en del av formatet, texten renderas med `white-space: pre-line`. Påminnelsen om latmasken efter mer än tre dagar bor i nivå 1-textens andra rad; det finns ingen separat banner.

Avatarerna i `src/assets/beefcake/` och ikonerna `favicon.ico`, `apple-touch-icon.png` och `pwa-*.png` i `public/` är **genererade**, aldrig handredigerade. Originalen ligger i `assets-source/` och byggs om med `uv run --with pillow python scripts/generate-beefcake-assets.py`. Per nivå finns tre bilder: `N.jpg` (nivån), `celebrate-N.jpg` (klarat testset i höjningsförslaget) och `plateau-N.jpg` (överst i "Vill du höja?"), alla ritade av `BeefcakeImage` i `BeefcakeBadge.tsx`. Nivå 5 till 7 och alla firande- och platåbilder är gjorda av Codex bildverktyg 2026-10-06 (1 254 px uppskalat till 2 048). Skriptet rör ikonerna i `public/` bara med `--icons`: de är appens egen symbol sedan 2026-10-04, och Cartman-huvudet ur `beefcake3.jpg` ska inte skriva över den av misstag.

**Eget ansikte** (sedan 2026-12-29): figuren på Hem är en knapp, och raden under Konto i Inställningar öppnar samma ruta (`FaceDialog`, egen chunk). Ett valt foto läggs i en cirkel lågt på huvudet och skärs av längs det gula mössbandet, så att mössan och de arga brynen ligger ovanpå. Därefter visar alla Cartman-bilder ansiktet: Hem, avataren (då beskuren till huvudet), "Vill du höja?", firandet och `/aret`. Samma villkor som Cartman: bara inloggad.

- Var huvudet sitter på de 21 bilderna står i `src/lib/faceGeometry.ts`, uppmätt för hand. **Byts eller läggs en bild till ska dess rad mätas om.** Bilderna i `src/assets/beefcake/` ändras aldrig, `src/lib/faceImage.ts` ritar ihop dem i webbläsaren när de behövs.
- Fotot sparas som 512 × 512 JPEG i `settings` under `own-face`, med kontots `owner-uid`: ett annat konto på samma enhet ser det aldrig, och utloggning raderar det. Det ligger inte i snapshoten, exporten eller felrapporterna och följer inte med till en annan enhet. Originalfotot sparas inte, så en ändring senare börjar med att välja bild igen.

## Ditt träningsår

Sidan `/aret` (sedan 2026-12-29) sammanfattar ett kalenderår, `?ar=2025` väljer år. Bara läsning. Reglerna bor i `src/lib/yearRecap.ts`; volymen räknas i `volume.ts` och längsta kedjan i `streak.ts` (`longestChain`, klippt till året).

- **Raden på Hem** visas 15 december till 31 januari (i januari gäller den förra året), från tio pass, inte under ett pågående pass, och tills genomgången öppnats på enheten (`beefcake-year-recap-seen` i localStorage). Länken i Statistik finns alltid.
- **Förvalt år** är i år, i januari förra året. Pass daterade i framtiden räknas inte. Ett pågående år jämförs med samma datum förra året.
- **Så växte dina lyft:** bästa setet årets första gång mot årets bästa, Epley, minst tre träningsdagar. Utan uppvärmning, kroppsvikt, tid och distans, och utan övningar som mest körs på 0 kg (Excel har enstaka rader med kroppsvikten 70 där). Ett pass med `Session.level` är aldrig startpunkt.
- **Elefanterna** är 6 000 kg styck (savannelefanttjur, Larramendi 2016 via Wikipedia, länkad på sidan).
- Cartman i kedjans nivå visas bara inloggad.

## Höjningsförslaget

En fast regel mot att stå still på samma vikt (sedan 2026-10-06), inte en programmotor: procent av träningsmax och cykler står under "Bygg inte" i BACKLOG. `src/lib/progression.ts` äger regeln och källhänvisningarna, och är det enda stället.

- **Platå:** bästa arbetssetet (tyngsta vikten, sedan flest reps på den) är detsamma i tre pass i rad, utan fler reps än passet före. Fler reps på samma vikt är framsteg. Tid och distans undantas, liksom vikt 0 på en vanlig viktövning. Kroppsviktsövningar räknas med (se nedan). Settypen sparas inte i historiken: uppvärmning faller bort för att den är lättare än toppsetet.
- **Steg:** stång och ez-stång 2,5 kg (två av minsta skivan i `plates.ts`), hantlar 1 kg (namnet innehåller "hantel" eller "hantlar"), allt annat 2,5 kg. Steget räknas från vikten man står på.
- **Test:** ett AMRAP-set (settyp Failure, `calibration` på setet i utkastet) på dagens vikt. e1RM med Epley och högst tio reps, tillbaka till de vanliga repsen (förra passets toppset), nedåt till hela steg. Från tio vanliga reps skiljer formeln inte längre: där ger fler reps än de vanliga ett steg.
- **Kroppsviktsövningar** (`kind: 'bodyweight'`, sedan 2026-10-06): Chins, Armhävningar och Triceps dips stång, satta ur `KIND_MAP` i `dataService.ts` på samma väg som muskelgrupp och utrustning (`backfillExerciseMeta`, `getOrCreateExercise`, seeden). Kg-fältet är det man hänger på sig, 0 är bara kroppen, och loggvyn säger det under övningsnamnet. Platå är samma regel på extra vikt och reps. Utan extra vikt är ett steg en rep till, och testet ger vanliga reps plus 1 om man klarar fler (eget val utan källa, `nextStep` och `calibrationTarget`); med extra vikt gäller de vanliga stegen. Excel-historiken har kroppsvikten (70) som vikt på de här övningarna och är med flit orörd: grafen hoppar från 70 till 0 och rekordet "tyngsta lyft" står kvar på 70 (Patrik: "skit i att det blir off bakåt").
- **Nästa pass:** testsetet sparas med `calibration` i historiken (sedan 2026-10-11). "Som förra gången", "+ Lägg till set" från noll och Förra-kolumnen läser förra passet genom `workSets` i `progression.ts`, som byter testsetet mot passets arbetsset; raden "Förra gången" visar det som faktiskt gjordes, med "(test)". Pass sparade före 2026-10-11 saknar märkningen.
- **Samma pass:** resultatraden efter testsetet har "Resten på N kg", som lägger in resten av dagens set på testets vikt med de vanliga repsen. Tas en höjning i dag rensas `next`, passet är då loggat på nya vikten. Aldrig automatiskt: efter ett set nära max är det användarens val. Klarat test firas med `Celebration` (konfetti, Cartman för inloggade).
- **Lagring:** `Exercise.progression` bär `holdAt` ("Håll vikten med flit": toppvikten när valet gjordes, tystar tills toppvikten ändras) och `next` (väntande förslag). Fältet ligger på övningen och följer därför med snapshoten till D1 och fungerar i gästläget; `validateSnapshot` släpper igenom okända fält, så Workern behövde inte ändras. `settings` valdes bort: den storen är per enhet. Vid gästsammanslagning vinner kontots övning, gästens val för en övning med samma namn följer inte med.
- **Efter svaret** (sedan 2026-12-22): "Höj bara ett steg" ändrar dagens set direkt. Ett nej lämnar knuffen "Jo, kom igen!" vid övningen (`nudgeText`), "Håll vikten med flit" gör det inte.
- **Gränssnitt:** `PlateauDialog` visas en gång per pass i Logga pass (markeringen `plateau-asked`, datum och program, per enhet i `settings`). En övning med väntande förslag frågas inte om igen. Förslaget visas som en rad vid övningen och ändrar aldrig en vikt utan tryck; det göms när förra passets toppvikt redan nått förslaget.

## Dina mål

En vikt och ett antal reps per övning (sedan 2026-12-30), i `Exercise.goal`, sparat med `saveExerciseSettings` som stångvikten. Reglerna bor i `src/lib/goals.ts`, kortet på Hem och övningens sida i `src/components/GoalCard.tsx`, rutan i `GoalDialog.tsx`.

- **Nått sparas aldrig**, det räknas ur historiken: ändras eller raderas passet rättar det sig självt. Ett set räknas från 84 dagar före `since` (dagen målet sattes): rutan vägrar ett mål som redan är klarat i det fönstret, så ett sådant set är loggat eller rättat efteråt. Ett äldre bästa får bli mål igen. Uppvärmning, partnerns set och framtida datum räknas inte, lättare pass gör det.
- **Stapeln** är bästa Epley mot målets, med högst tio reps på båda sidor, högst 99 % tills målet är nått. Procenten skrivs aldrig ut. "Bäst nu" och vad som är kvar gäller samma set som stapeln, vid lika det med flest reps. Startpunkten ligger fast, så den krymper inte med tiden.
- **Förslagen** kräver tre träningsdagar på 56 dagar. Vikten är nästa jämna 10, annars 5, annars 2,5 kg över det tyngsta på 12 veckor, högst 15 % upp, annars `stepFor`. Repsen är de vanliga på den vikten, testsetet undantaget. 56 dagar, tre dagar och 15 % är egna val utan källa. "Dölj" gäller enheten (`beefcake-goal-hints-hidden`).
- **Loggvyn** firar en gång per mål och öppnat pass, när ett set bockas eller ett bockat rättas med stegknapparna. Skrivs värdet om i fältet efter bocken syns det först i översikten. Når ett superset två mål samtidigt nämner panelen det första, översikten båda. `/snabb` firar inte, där syns det nådda målet på Hem.
- **Inget mål** på kroppsvikt, tid och distans, eller på det som mest körs på 0 kg: Excel har kroppsvikten som vikt där.
- Ingen programmotor: målet ändrar aldrig en vikt, har inget slutdatum och gissar inget. Vid gästsammanslagning vinner kontots övning, så gästens mål på samma övning följer inte med (som `progression`).

## Muskelgrupper

`MUSCLE_GROUP_MAP` och `EQUIPMENT_MAP` i `dataService.ts` mappar övningsnamn till muskelgrupp respektive stång (`skivstång` 20 kg, `ez-stång` 10 kg, stångvikterna i `src/lib/plates.ts`). `backfillExerciseMeta()` körs i `syncSeed` och fyller på det som saknas, aldrig över ett satt värde. Övningar utan mappning visas som "Övrigt" i statistiken och får ingen plattrad i loggvyn. Både grupp och utrustning härleds ur namnet, de väljs aldrig av användaren vid loggning. Ett nytt namn som saknas i kartorna men är exakt en databasposts svenska eller engelska namn (en övning tillagd från `/ovningar`) får sedan 2026-12-02 grupp, stång och typ ur posten när övningen skapas (`metaFromDbExercise` i `src/lib/exerciseDb.ts`: primär muskel till appens grupper, skivstång och ez-stång, styrka med bara kroppen blir `bodyweight`, stretch får inget). Databasen laddas då i `getOrCreateExercise`; går den inte att ladda skapas övningen utan grupp som förut. Övningar som redan finns fylls inte på i efterhand.

## Kroppsfiguren på Hem

Kortet "Musklerna, senaste 7 dagarna" (sedan 2026-12-29) färgar en kropp framifrån och bakifrån efter set per muskelgrupp. Reglerna och kartan från grupp till muskel bor i `src/lib/muscleMap.ts`, kortet i `src/components/MuscleMap.tsx`. Bara läsning.

- **Fönstret** är i dag och sex dagar bakåt, inte från måndag som "Denna vecka": det nollas aldrig av kalendern. Set räknas exakt som i Statistik (test), alltså även uppvärmning. Färgerna är Statistikens band (`classifyWeeklySets`). Ingen återhämtning i procent: kortet säger bara set och dagar.
- **Listan** har alla grupper som tränats någon gång och är vägen för tangentbord och skärmläsare, figuren är `aria-hidden`. Kondition och Övrigt finns inte på figuren och visas bara med set i fönstret. "Längst sedan" gäller grupper som väntat 7 till 56 dagar (eget val).
- **Svaret** ligger direkt under figuren under 900 px (`order` i CSS) och rullas fram om bottenmenyn täcker det. Figurens plats är reserverad i både höjd och bredd, så inget flyttas när den laddats.
- **Gräns:** en övning har en enda grupp, så Leg curl ("Ben") färgar framsidan av låret och inte baksidan. Att flytta den i `MUSCLE_GROUP_MAP` ändrar också Statistik.
- **Figuren** (`src/data/bodyFigure.ts`, egen chunk, 19 kB gzip) kommer ur react-native-body-highlighter, MIT, låst commit i filhuvudet. Licenstexten i `public/licenses/body-figure.txt` måste följa med så länge figuren används. Går chunken inte att ladda visas listan ensam.

## Övningsdatabasen

873 övningar ur free-exercise-db (public domain, Unlicense), låsta till en commit i både `scripts/generate-exercise-db.py` och `EXERCISE_DB_COMMIT` i `src/lib/exerciseDb.ts` så text och bild aldrig glider isär. `src/data/exerciseDb.json` är **genererad**, aldrig handredigerad (202 kB, egen chunk som bara laddas på `/ovningar` och via `loadExerciseDb()`; stegen ligger i `exerciseDbSteps.json` och laddas på övningens sida). Bilderna (två rutor per övning, 850 × 567) hämtas i körtid från jsDelivr och cachas av service workern (`exercise-images`, 400 senaste, 180 dagar), så sedda övningar finns offline. Animationen är ren CSS: slutrutan ligger över startrutan och växlar opacitet var 0,8 sekund, stilla under `prefers-reduced-motion`. Animationen visas bara där en övning är vald (databasens detaljsida, Teknik-kortet); översiktens kort och programredigerarens miniatyrer har `still` och laddar bara startrutan, sedan 2026-12-28 som egen webp i 320 px ur `public/exdb` (`scripts/generate-exercise-thumbs.py`, körs om när commit byts, inte i precachen) (Patrik 2026-09-15: 24 blinkande kort stör sökningen och laddar dubbelt).

**Startprogram** (`src/data/starterPrograms.ts`) är tre nybörjarupplägg med källa som Program-sidan skapar som vanliga `Template`-poster med ett tryck: samma `createTemplate` som formuläret, övningar via `getOrCreateExercise` (som sedan 2026-09-13 sätter muskelgrupp och utrustning ur namnkartorna direkt). Progressionen står som text, Beefcake räknar inte ut vikter.

Databasen är **inte** en del av datamodellen: `Exercise` får inget nytt fält. Egna övningar kopplas via `EXERCISE_DB_MAP` i `src/lib/exerciseDb.ts` (övningsnamn → databas-id, jämfört på gemener och trimmat, samma mönster som muskelgruppskartan). En övning med rad i kartan får miniatyr i programredigeraren och Teknik-kort på `/exercises/:id`; en utan får en länk som söker på namnet. Teknik-kortet (sedan 2026-12-02) och programredigerarens miniatyr (sedan 2026-12-23) slår också upp databasens eget namn (`useDbId` i `ExerciseAnimation.tsx`). Loggvyn visar inga bilder: gymmet är inte stället att titta på teknik (Patrik 2026-09-13). Namn och instruktioner är svenska ur `scripts/exerciseDbSv.json` (maskinöversatt 2026-09-15 med gemensam ordlista, handredigerbar, generatorn stoppar om ett id saknas eller stegantalet skiljer); originalnamnet ligger kvar som `nameEn` och sökningen matchar båda. Filtret Typ har "Allt utom stretch" (`NO_STRETCH`) och sparas per enhet i IndexedDB-storen `settings` (`exercise-db-category`), muskel och utrustning sparas inte. Muskel, utrustning, nivå och kategori har svenska etiketter i samma fil, och testet kräver att varje värde i datan har en etikett och att varje id i kartan finns.

## Arkitektur

Vite 8 · Preact 10 · TypeScript strict · wouter · `idb` · Chart.js (lazy) · vite-plugin-pwa (Workbox) · Cloudflare Worker · D1 · Access. Cirka 2 000 rader klientkod.

```
src/main.tsx              entry, registerSW (prompt), syncSeed sedan render
src/app.tsx               Router, navigering, rutter
src/app.css               all styling, tokens överst
src/components/           Button, Card, Stat, EmptyState, Field, LoginGate (inloggning, useAuthUser), RestTimer, PlateCalculator, CloudSyncStatus, UpdateBanner (ny version väntar), BeefcakeBadge (märke, avatar, useBeefcakeStreak), PlateauDialog ("Vill du höja?"), FaceDialog (eget ansikte), MuscleMap (kroppsfiguren på Hem), GoalCard och GoalDialog (Dina mål), ExerciseAnimation (två bildrutor som växlar)
src/db/schema.ts          IndexedDB-schema och typer
src/db/seedData.ts        GENERERAD, all träningshistorik
src/lib/date.ts           all datumhantering, tidszonssäker (även mondayISO, isoWeek). Använd den, aldrig new Date() rakt av
src/lib/format.ts         vikt och set som text, svensk notation
src/lib/volume.ts         volymformeln, enda stället
src/lib/hypertrophy.ts    set per vecka mot bandet 10-20
src/lib/streak.ts         beefcake-nivån ur passdatumen, cardio separat
src/lib/cardio.ts         aktivitetsförslag, raden "45 min · 3,2 km" och formulärets kontroll (1 till 1 440 min, 0 till 1 000 km)
src/lib/superset.ts       supersetgrupper och avbockning över gruppen
src/lib/dayPlan.ts        ifyllda set, Vikter i dag, Ändra alla set, uppehåll
src/lib/nextPrograms.ts   nästa pass i rotationen ur historiken för Hem
src/lib/plates.ts         skivor per sida och stångvikt per utrustning
src/lib/exerciseMetrics.ts Epley-1RM, grafens mått per genomförande, rekord per repsantal
src/lib/warmup.ts         uppvärmningsset ur första arbetssetet
src/lib/progression.ts    höjningsförslaget: platå, steg per utrustning, nästa vikt ur ett AMRAP-set
src/lib/sessionSummary.ts passöversikten efter Slutför: förra gången, nya rekord, bäst på 12 veckor, passets längd
src/lib/partner.ts        Träna två: vems tur, räkna och ångra partnerns set
src/lib/handover.ts       Träna två: passlänken, kodning och validering
src/lib/restView.ts       den stora vilan: setet du nyss gjorde, vad som kommer härnäst
src/lib/beatTarget.ts     raden om vad som slår ditt bästa på 12 veckor, och märket Bäst
src/lib/goals.ts          Dina mål: nått, hur långt kvar, förslag
src/lib/yearRecap.ts      Ditt träningsår: årets summor, kedja, ökningar och raden på Hem
src/lib/muscleMap.ts      kroppsfiguren på Hem: set per muskelgrupp på sju dagar, dagar sedan, grupp till muskel
src/lib/faceGeometry.ts   var huvudet sitter på varje Cartman-bild, och fotots läge under mössan
src/lib/faceImage.ts      ritar ihop foto och figur på canvas
src/services/faceService.ts eget ansikte: läs, spara, ta bort, per enhet och konto
src/lib/exerciseDb.ts     övningsdatabasen: laddning, svenska etiketter, sökning, namnkarta egna övningar → databas-id
src/components/WorkoutBar.tsx  raden för pågående pass på andra sidor än Hem och loggvyn
src/data/bodyFigure.ts    kroppsfigurens SVG-banor (MIT), redigeras inte för hand
src/data/exerciseDb.json  GENERERAD ur free-exercise-db, se scripts/generate-exercise-db.py
src/assets/beefcake/      GENERERADE avatarer, se assets-source/ och scripts/
src/services/authService.ts   Firebase Auth från gstatic-CDN, ingen npm-beroende, svenska felmeddelanden
src/services/dataService.ts   alla läsningar, skrivningar och statistik
src/services/timerService.ts  vilotimerns presets, notiser och start-event
server/src/auth.ts          Firebase ID-token verifierad med jose mot Googles JWKS, kräver email_verified
server/src/index.ts         snapshot-API med revisionslås och månadskopior, /api/revisions, /api/restore, /api/client-error, /api/reminders och cronen sendLazyReminders
server/src/email.ts         latmask-brevet via Resend
server/src/reminders.ts     lazyDays (regeln) och stockholmToday
server/migrations/          D1-schema: snapshots, reminders, write_quota, client_errors
src/pages/                Home, LogSession, LogCardio (/cardio), QuickLog (/snabb), Templates, History, SessionDetail, ExerciseDetail, ExerciseDatabase (/ovningar), Stats, YearRecap (/aret), Settings (export, import, kroppsvikt)
```

Rutter: `/` · `/log` (stödjer `?from=<sessionId>`, `?template=<id eller namn>` (`findProgram`: Program skickar id, Hem namn) och `?date=<YYYY-MM-DD>`) · `/cardio` (`?date=`, `?id=`) · `/snabb` (`?date=`, `#pass=` ur Träna två) · `/templates` · `/history` · `/history/:id` · `/exercises/:id` (egen övning, statistik) · `/ovningar` (databasen, stödjer `?q=`) · `/ovningar/:id` · `/stats` · `/aret` (`?ar=`) · `/settings`. GitHub Pages saknar SPA-fallback, så `scripts/spa-routes.mjs` (sist i `npm run build`) kopierar `index.html` till en `.html` per fast rutt (svar 200): en ny fast rutt ska in i listan där. Samma skript skriver `404.html` som en kopia av appen (sedan 2026-11-24), så rutter med id öppnas vid första besöket (svar 404, rätt sida) och en okänd adress får appens "Sidan hittades inte".

Loggvyn startar timern genom att skicka `beefcake-start-timer` på `window`; `RestTimer` lyssnar. På andra sidor är den monterad dold i `Shell` (sedan 2026-12-26), så signalen hörs även där; `stopRestTimer()` tystar den när passet är slut. Det håller avbockning och timer i olika komponenter utan delad state. Alarmtiden lagras lokalt per enhet i IndexedDB-inställningarna: standard är 19 sekunder, användaren kan välja 1 till 3 600 sekunder eller låta ljudet fortsätta tills det tystas manuellt.

## Architecture

Schemat i korthet; filerna står under §Arkitektur ovan och synken under §Lagring och nödräddning.

```mermaid
graph LR
  USER[Webbläsare eller PWA]

  subgraph WEB["buildapp.se/beefcake"]
    APP[Preact-app]
    IDB[(IndexedDB lokal cache)]
    SW[Service worker Workbox]
  end

  FB[Firebase Auth]
  EXDB[free-exercise-db bilder via jsDelivr]

  subgraph CF["Cloudflare"]
    W[Worker beefcake-api]
    D1[(D1 beefcake snapshots)]
    CRON[Cron 17 UTC]
  end

  RESEND[Resend latmask-mejl]
  GHA[GitHub Actions till Pages]

  USER --> APP
  APP --> IDB
  APP --> SW
  APP --> FB
  APP --> EXDB
  APP -->|ID-token, snapshot| W
  W --> D1
  CRON --> W
  W --> RESEND
  GHA --> APP
```

## Stack

- Inloggning: Firebase Auth (Google eller e-post med lösenord), Workern verifierar ID-token med jose och kräver bekräftad adress; gästläge utan konto
- Backend: Cloudflare Worker `beefcake-api` (`server/src/index.ts`) med daglig cron för latmask-mejlet
- Databas: Cloudflare D1 `beefcake` (versionsnumrerade snapshots per adress), IndexedDB som lokal cache
- Frontend: Preact, Vite, wouter, Chart.js, PWA via vite-plugin-pwa
- Kod: TypeScript strict
- E-post: Resend
- Tester: Vitest
- CI: GitHub Actions kör test, lint och Worker-kontroll och publicerar Pages vid push till `master`
- Hosting: GitHub Pages, buildapp.se/beefcake; API på beefcake-api.buildapp.se

## Konventioner

- TypeScript strict, ingen `any`, funktioner lyckas eller kastar.
- Svenskt gränssnitt. Decimalkomma (12,5), mellanslag som tusentalsavgränsare (12 500), **aldrig tankstreck**.
- Desktop är den primära upplevelsen, mobilen ska ändå vara fullvärdig. Brytpunkter: mobil under 768 px, tablet 768 till 1199 px, desktop från 1200 px. Tryckytor på mobil minst 44 × 44 px; enda undantaget är settypsbrickan i loggvyn (32 px, trycks sällan). Tabeller som inte ryms på telefon renderas som kort med `.history-list-cards` och `.history-list-table`, aldrig med sidled-scroll.
- Loggvyn på telefon: inga stegknappar, inget tangentbordsbyte (`inputMode` decimal på kg, numeric på reps), RPE som bricka, plattor som text under tabellen. Tablet (768 till 1199 px) är finger, inte mus, och får samma kompakta Föregående och samma frånvaro av stegknappar; settabellen måste rymmas i kortet utan inre sidled-scroll på 768 px (574 px). Vilotimern är det enda som får `--font-mono`.
- Alla vyer byggs med komponenterna i `src/components/`, aldrig ad-hoc `class="card"`. Dialogrutor byggs med `Dialog` (roll, namn, fokus, Tab, Escape), öppna menyer stängs med `useDismiss`.
- Fokus får inte hamna under det som ligger fast på skärmen (WCAG 2.4.11): `scroll-padding` på `html`, sist i `app.css`, följer headern, bottenmenyn och loggvyns panel. Ändras deras höjd ska den följa med. Röd text på `--surface-hover` är `--danger-on-tint`.
- Listor som inte är `<ul>` (stapellistan, Statistikens muskelgruppschips) får `role="list"` med aria-label och `role="listitem"` per rad, så skärmläsare läser antalet. Kompakt text som "27,5×10" får aria-label med den fulla texten på cellen.
- Färger kommer alltid från tokens i `app.css`, också utanför `:root`: settypsbrickor, timern och plattkalkylatorn har egna tokens med mörk variant, `--on-accent` för text på fyllda ytor. Hårdkodad hex i `.tsx` är förbjudet (undantag: skivornas IPF-färger i PlateCalculator, en fysisk egenskap), Chart.js läser via `getCSSVar()`. Ljust läge är AA-räknat 2026-09-01: text, muted, accent, success, warning och danger håller minst 4,5:1 mot surface och surface-raised. Nya tokens dokumenteras med kommentar i `app.css`.
- Typografi: Geist, self-hostad. Rubriker 800 med `-0.02em`, brödtext `line-height: 1.7`, `tabular-nums` på allt numeriskt. Geist Mono bara i vilotimerns siffror.
- `.card` är stilla; lyft vid hover hör bara till klickbara kort (`.history-card`).
- Fokus på fält: `outline: 2px solid transparent` plus egen ram och skugga, aldrig `outline: none`: i forced colors tas skuggan bort och bara konturen syns. Reducerad rörelse stängs av globalt sist i `app.css`; `html` har `font-size: 100%` så webbläsarens textstorlek gäller (sedan 2026-11-25).
- `alert()`, `confirm()` och `prompt()` är förbjudna. De blockerar appen och gör automatiserad testning omöjlig.
- Minsta ändring som helt löser uppgiften. Inga refaktoreringar på vägen.
- `npm test` (Vitest) täcker de rena beräkningarna i `src/lib/`. Den kör före `npm run build` i deploy-workflowen, så ett rött test stoppar deployen.

## Inloggning och säkerhet

Firebase Auth i ett eget projekt för Beefcake (inte grammats `grammat-78450`, beslut 2026-09-02), Google eller e-post med lösenord, samma mönster som grammat och sipdeck. `src/config.ts` bär de publika identifierarna (apiKey, authDomain, projectId), tomt projectId betyder ingen inloggning. `LoginGate` styr appen när moln är konfigurerat; utan `VITE_BEEFCAKE_API_URL` finns ingen grind alls (lokal utveckling).

**Gästläge (beslut 2026-10-03).** Appen går att använda utan konto: passen sparas bara i enhetens IndexedDB, ingen uppladdning (`syncSnapshotNow` hoppar över när ingen är inloggad). Kontomärket `owner-uid` är då `guest`, satt av `canBrowseAsGuest` när enheten är tom. Ligger ett kontos data på enheten (märke med uid, eller äldre data utan märke) krävs inloggning som förut, så en utgången session aldrig blandar gästpass med kontots. **Undantag sedan 2026-10-10 (Patriks beslut, för snabb start):** bär enheten märket `beefcake-resume-uid` i localStorage visas appen innan Firebase svarat, se §Lagring. En återkallad session visar alltså kontots pass tills svaret kommit, en gång: svaret "utloggad" tar bort märket och inloggningen visas. Samma pass gick redan att se i flygläge, eftersom Firebase behåller användaren vid nätfel. Vid inloggning slås gästens data ihop med kontots (`mergeGuestIntoAccount` i `src/lib/snapshot.ts`, kontot vinner vid namnkrock på övning och program, kroppsvikt per datum) och laddas upp; det är det enda undantaget från regeln att lokal data aldrig laddas upp under ett konto (OWASP 2026-09-16, A01). Misslyckas den uppladdningen står inställningen `guest-merge-pending` kvar tills en synk lyckas, och nästa start slår ihop igen i stället för att låta D1 skriva över (sedan 2026-12-23). Gästen ser varningsrutan `GuestSaveBanner` efter varje sparat pass, "Logga in" i headern och sidebaren och `/konto` med inloggningen. Cartman (märket och avataren) visas bara inloggad; favicon, PWA-ikoner och og-bild är appens egen symbol sedan 2026-10-04. Därför är appen indexerbar sedan 2026-10-22 (Patriks beslut): `noindex` borttagen, `/beefcake/` i buildapp.se:s sitemap. Workern verifierar ID-token med `jose` mot Googles JWKS och kräver `email_verified`, eftersom D1-datan ligger under adressen: utan kravet kunde vem som helst registrera någon annans adress med lösenord och läsa dennes pass. E-postkonton får Firebase eget bekräftelsemejl, grinden visar "Jag har bekräftat" tills adressen är bekräftad. Firebase-SDK:n cachas av service workern (`runtimeCaching` på gstatic) så appen startar offline med sparad inloggning.

Den gamla lösenordsgrinden (`PasswordGate`, `AUTH_HASH` i bundlen) och Cloudflare Access framför API:t är borttagna 2026-09-02. IndexedDB är okrypterat, och GitHub Pages kan inte sätta CSP-headers.

## Audits
- UX: 2026-12-23, warn, 4 of 8 script checks pass on 8 routes locally; targets: calendar days 40 px (documented exception), the dock inputs are 35 px inside 48 px labels; the lost draft on the log view is a script error (weight survives reload, checked)
- OWASP Top 10: 2026-12-23, pass, code review by Claude of the Worker and client, no live probe; 0 high, 0 medium open. Checked: A01 owner per verified e-mail, account and guest separation on the device, sign-out; A03 bound SQL, no raw HTML in the views, CSV escape; A04 quotas, size caps, revision lock; A07 token verification; A08 lockfile install in CI, `npm audit` 0; A09 error reports carry no workout data. No new security finding; data-loss bugs in sync fixed (BACKLOG). Open lows as before (registration cap, Firebase SDK without SRI). Earlier: 2026-11-24, pass, code review (Gemini 4 Neon High, every finding checked by Claude), no live probe; 0 high, 0 medium open. 7 findings: 5 fixed (quota before body and no D1 write past the cap, reminders in the quota, cron survives a Resend error, login gate closed for another account's data, CSV formula escape, 413/429 logged), 1 refuted (headers: zone sends nosniff and HSTS, all API responses no-store), 2 lows to BACKLOG (the rest of the reminder finding: a global reminder/account cap; Firebase SDK from gstatic without SRI). Earlier: 2026-10-30, pass, Mistral Large, 0 high, 0 medium reported
- Headers: 2026-10-29, pass, 6 of 6 on buildapp.se/beefcake and beefcake-api; beefcake.buildapp.se 1 of 6 accepted (Firebase Auth domain, frame headers would break /__/auth/iframe)
- TLS: 2026-09-16, pass, SSL Labs A+ on beefcake.buildapp.se (GitHub Pages) and on buildapp.se (TLS 1.2 minimum since today)
- Lighthouse: 2026-12-23, pass, local production build without cloud, mobile: a11y 100, best practices 100, SEO 100 on home, log and stats, performance 99, CLS 0; /ovningar performance 94. Not run against the live site (the suite requires an isolated deployment)
- Markup: 2026-12-23, pass, 0 HTML findings, 0 broken links on buildapp.se/beefcake (one page)
- npm audit: 2026-12-23, pass, 0 vulnerabilities (new scoped override: node-html-parser under vite-prerender-plugin)
- Secrets: 2026-09-24, pass, gitleaks 0 findings in 164 commits, 3 reviewed in .gitleaksignore
- Actions: 2026-09-24, pass, zizmor 0 high, 0 medium, 0 low
- Mutation: 2026-11-04, pass, Stryker 10.1.1 on 15 src/lib files 99,00 % (was 97,35 % the same day), 12 survivors all reviewed as equivalent, 7 new tests, no bugs; cardio 100,00 % (0,00), importValidation 99,62 % (95,85), volume 92,86 % (1 equivalent), rest 98 to 100 %; src/services not rerun: cloudSyncService 99,03 %, timerService 97,79 % (2026-10-27), dataService 38,54 % (2026-10-31)
- WCAG 2.2 AA: 2026-12-23, pass, axe 4.14.0 0 violations live (one page) and locally on 8 routes with data at 393 and 1280 px; scripted keyboard sweep of the same routes: every stop has a visible indicator and none is covered after the fixes the same day; no screen reader
- Headers (automated): 2026-10-27, pass, 6 of 6 on buildapp.se/beefcake, Observatory B+ on buildapp.se
- Secrets (automated): 2026-10-06, pass, 2 targets; 0 failed, 0 blocked; evidence C:/dev/aifabriken/.runs/audits/2026-10-06-batch-s/beefcake.json
- Actions (automated): 2026-10-06, pass, zizmor 0 high, 0 medium, 0 low; evidence C:/dev/aifabriken/.runs/audits/2026-10-06-batch-a/beefcake.json
- Markup (automated): 2026-12-23, pass, 0 HTML findings, 0 broken links on buildapp.se/beefcake
- WCAG 2.2 AA (automated): 2026-12-23, needs-review, axe 4.14.0 0 violations on buildapp.se/beefcake (one page)
- WCAG 2.2 AA (speed pass): 2026-11-25, pass, axe 4.14.0 0 violations on 9 views at 390 and 1440 px live (guest) and locally with 418 seeded sessions; before: label-content-name-mismatch 15 nodes on History and 8 on Programs (with data only); manual keyboard pass not done
- Performance: 2026-12-28, warn, `/ovningar` 4,1 s LCP and 407 kB (7,0 s and 1 753 kB before, same script, local gzip build, 390 px 4x CPU Slow 4G). Other views 2026-11-25, headless Chromium without service worker, 390 px 4x CPU Slow 4G: LCP about 2,0 s on most views; CLS 0 on all nine views (was 0,427 on Home and 0,117 on Stats); 237 kB per view; hashed assets cached 4 h only (zone setting, BACKLOG P2)
- OG image: 2026-10-25, pass, 1200x630 PNG, https://buildapp.se/beefcake/og-image-1200x630.png
- Database: 2026-10-25, CF D1, Firebase for login only
- Dependabot: 2026-11-24, pass, 0 open alerts (minimatch #7 closed by the overrides in `bb0b71d`)
