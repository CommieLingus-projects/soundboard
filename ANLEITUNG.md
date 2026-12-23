# Soundboard – Anleitung

Ein lokales Soundboard für Windows 10/11. Es mischt dein Mikrofon und deine Sounds
zu **einem** Gerät, das du in Discord oder Zoom als Mikrofon auswählst.
Das Programm braucht kein Internet und hat keine automatischen Updates.

```
Mikrofon ─► Rauschunterdrückung ─► Ducking ─┐
                                            ├─► "CABLE Input"  ══►  Discord/Zoom: "CABLE Output"
Sounds ─────────────────────────────────────┘
   └──────────────────────────────────────────► deine Kopfhörer (Mithören)
```

---

## 1. Einmalig: Werkzeuge installieren

1. **Node.js (LTS-Version)** von https://nodejs.org herunterladen und installieren.
   Alle Häkchen auf Standard lassen.
2. **VB-Cable** von https://vb-audio.com/Cable/ herunterladen.
   ZIP entpacken, `VBCABLE_Setup_x64.exe` **als Administrator** ausführen, dann **PC neu starten**.
3. Optional, aber empfohlen: **VS Code** (https://code.visualstudio.com) als Editor.

**VB-Cable auf 48 kHz stellen:**
1. Windows-Taste drücken, „Sound“ eingeben und **Systemsteuerung › Sound** öffnen.
2. Im Tab **Wiedergabe** einen Doppelklick auf „CABLE Input“ machen.
   Unter **Erweitert** „2 Kanal, 24 Bit, 48000 Hz“ wählen.
3. Im Tab **Aufnahme** dasselbe für „CABLE Output“ einstellen.

## 2. Programm testen

1. Den Ordner `soundboard` z. B. nach `C:\Users\DEINNAME\soundboard` entpacken.
2. Im Ordner in die Adresszeile des Explorers `cmd` tippen und Enter drücken.
   Es öffnet sich ein Terminal direkt in diesem Ordner.
3. Einmalig die benötigten Pakete herunterladen (das dauert 1–2 Minuten):
   ```
   npm install
   ```
4. Programm starten:
   ```
   npm start
   ```

## Neue Versionen veröffentlichen (ab 1.2, über GitHub)

Der Code liegt in einem GitHub-Repository. Neue Versionen entstehen so:

1. In `package.json` die `"version"` erhöhen, z. B. auf `1.2.1`.
2. Die Änderung auf den Branch `main` hochladen (`git commit -am "Version 1.2.1"` und `git push`).
   Wenn Claude die Änderungen macht, erledigt Claude das.
3. GitHub merkt die neue Versionsnummer, baut den Installer automatisch auf einem Windows-Rechner
   in der Cloud (Tab **Actions**, dauert ca. 5–10 Minuten) und veröffentlicht ihn unter **Releases**.
   Änderungen ohne neue Versionsnummer lösen kein Release aus.
4. Du und deine Freunde klickt im Soundboard links unten auf **„Nach Updates suchen“**.

Das Soundboard sucht **nie von selbst** nach Updates – nur wenn jemand auf den Button klickt.
Wer noch Version 1.1.x hat, muss die 1.2.0 **einmal** von Hand installieren (Download unter Releases).
Danach geht es per Button.

## Update von einer älteren Version (ohne GitHub)

Den Inhalt des neuen ZIPs über den alten Ordner kopieren und alle Dateien ersetzen.
Danach `npm install` und `npm run dist` ausführen und die neue `.exe` installieren.
Sounds und Einstellungen bleiben erhalten.

## 3. Installer bauen (.exe)

Im selben Terminal:
```
npm run dist
```
Nach ein paar Minuten liegt im Ordner `dist` die Datei
**`Soundboard Setup 1.0.0.exe`**. Das ist dein fertiger Installer.
Doppelklicken, installieren, fertig. Danach gibt es eine Verknüpfung auf dem Desktop.

Beim ersten Start zeigt Windows „Der Computer wurde durch Windows geschützt“
an, weil der Installer nicht signiert ist. Klick dann auf
**„Weitere Informationen“** und **„Trotzdem ausführen“**.

**An Freunde weitergeben:** Schick ihnen einfach die `.exe`, z. B. per USB-Stick,
Discord oder Cloud-Ordner. Jeder muss vorher **VB-Cable** installieren (Schritt 1.2).

**Neue Version:** Code ändern, in `package.json` die `"version"` erhöhen
(z. B. `1.0.1`), wieder `npm run dist` ausführen und die neue `.exe` installieren.
Sounds und Einstellungen bleiben dabei erhalten.

## 4. Einrichten im Programm

| Einstellung | Was wählen |
|---|---|
| Mikrofon | dein echtes Mikrofon/Headset |
| Call-Ausgang | **CABLE Input (VB-Audio Virtual Cable)** – wird automatisch gewählt |
| Kopfhörer | deine Kopfhörer, **nicht** das CABLE |
| Rauschunterdrückung | „Stark (KI)“ für Tastatur, Lüfter usw. |

Am unteren Pegel **„Call-Ausgang“** siehst du, was die anderen hören.

## 5. Einrichten in Discord / Zoom

**Discord:** Einstellungen › Sprache & Video
- Eingabegerät: **CABLE Output (VB-Audio Virtual Cable)**
- **Rauschunterdrückung: Aus** (sonst filtert Discord deine Sounds weg)
- Echounterdrückung: Aus
- Automatische Verstärkungsregelung: Aus
- Eingabeempfindlichkeit: am besten „Automatisch bestimmen“ ausschalten und den Regler ziemlich weit nach links schieben,
  oder Push-to-Talk nutzen. Bei Push-to-Talk hören die anderen deine Sounds nur, solange du die Taste drückst.

**Zoom:** Einstellungen › Audio
- Mikrofon: **CABLE Output (VB-Audio Virtual Cable)**
- „Mikrofonlautstärke automatisch anpassen“: aus
- Hintergrundgeräusche unterdrücken: **Niedrig**,
  oder **„Originalton für Musiker“** aktivieren und im Meeting oben links einschalten

## 6. Bedienung

- **Sounds hinzufügen:** Button oben links oder Dateien ins Fenster ziehen
  (MP3, WAV, OGG, FLAC, M4A).
- **Abspielen:** auf ▶ klicken. Nochmal klicken stoppt den Sound.
- **Name ändern:** auf den Namen klicken und lostippen.
- **Lautstärke pro Sound:** Schieberegler am Button.
- **Hotkey:** auf ⌨ klicken und die gewünschte Taste drücken. Hotkeys funktionieren auch,
  wenn Discord oder ein Spiel im Vordergrund ist.
  Gute Tasten sind der **Ziffernblock** oder Kombinationen wie `Strg+Alt+1`.
  `Esc` bricht ab, `Entf` entfernt den Hotkey.
- **Alle stoppen:** Button oben, auch mit eigenem Hotkey.
- **Ducking:** Solange ein Sound läuft, wird dein Mikro leiser
  (Stärke einstellbar über „Mikro während Sound“).

Deine Sounds und Einstellungen liegen unter `%APPDATA%\Soundboard`.

## 6b. Neue Clips einfach holen (ab Version 1.1)

**⏺ Aufnehmen – „Was gerade läuft“**
1. Spiel den Clip ganz normal ab, z. B. ein YouTube-Video im Browser.
2. Klick im Soundboard auf **⏺ Aufnehmen** und danach auf **⏹ Stopp**.
3. Der Editor öffnet sich, die Stille ist schon abgeschnitten. Jetzt noch zuschneiden und **💾 Speichern**.

Es wird *alles* aufgenommen, was gerade am PC zu hören ist. Schalte andere Tabs
oder Discord-Stimmen vorher stumm.

**⟲ Replay-Puffer – „Die letzten Sekunden retten“**
- Links unter „Aufnahme & Replay“ den **Replay-Puffer** einschalten.
- **⟲ Replay** öffnet die letzten 15, 30 oder 60 Sekunden im Editor.
- Mit dem Hotkey „Replay speichern“ wird sofort ein neuer Button angelegt,
  ohne dass das Fenster aufgeht (praktisch mitten im Spiel). Zuschneiden kannst du später mit ✎.
- ⚠️ Nur für Videos, Streams und Spiele nutzen. Mitspieler im Call ohne deren Zustimmung
  aufzunehmen ist in Deutschland strafbar (§201 StGB).

**🔗 Links**
- Link zu einer `.mp3`/`.wav` oder zu einer Seite mit einem Sound darauf
  (z. B. Meme-Soundboard-Seiten). Am schnellsten geht es, den Link einfach mit **Strg+V** ins Fenster einzufügen.
- YouTube, TikTok & Co. gehen bewusst nicht direkt. Dafür nimmst du **⏺ Aufnehmen**.

## 6c. Der Editor

Er öffnet sich bei neuen Clips automatisch und bei bestehenden Sounds über **✎**.
Das Original bleibt immer gespeichert, du kannst also jederzeit neu bearbeiten.

- **Wellenform:** Mit der Maus einen Bereich ziehen oder die weißen Ränder verschieben.
  **🔍 Zoom** vergrößert die Auswahl für einen genauen Schnitt.
- **Leertaste** = Anhören/Stopp. **▶ Original** spielt die Auswahl ohne Effekte ab.
  Das Vorhören läuft nur auf deinen Kopfhörern, nie im Call.
- **Regler:** hoch/runter ziehen oder Mausrad. Mit **Shift** geht es fein, **Doppelklick** setzt zurück.
  Grün bedeutet „verändert“. Während du drehst, spielt der Sound automatisch neu ab.
- **Presets:** Radio, Telefon, Große Halle, Stadion-Echo, Helium, Monster, Roboter,
  Zeitlupe, Vorspulen, Kaputter Lautsprecher, Bass Boost, Unterwasser.

| Bereich | Regler |
|---|---|
| Lautstärke | Gain, Fade In, Fade Out, „Lautstärke angleichen“ (alle Sounds gleich laut) |
| Zeit & Tonhöhe | Tempo (ohne Tonhöhe zu ändern), Pitch (in Halbtönen), **Morph** (Monster ↔ Helium) |
| Equalizer | Low Cut, Bass, Mitten, Höhen, High Cut |
| Raum | Hall, Raumgröße, Echo, Echo-Zeit, Feedback |
| Dynamik | **De-Esser** (Stärke, S-Frequenz) gegen scharfe S-Laute, **Kompressor** (Threshold, Ratio, Attack, Release, Makeup) |
| Charakter | Verzerrung, Roboter, Lo-Fi |

Kompressor-Tipp: Threshold runterdrehen, bis die lauten Stellen gebändigt sind, Ratio 3:1–6:1.
„Threshold: aus“ bedeutet: Kompressor ist aus.

## 6d. Sounds teilen (Soundpakete)

- **📦 Teilen** → Sounds auswählen → **Exportieren** erzeugt eine `.soundpack`-Datei.
  Namen, Lautstärke, Effekte und Originale kommen mit, Hotkeys nicht.
- Freunde öffnen die Datei per **Doppelklick**, ziehen sie ins Fenster oder nutzen
  **📦 Teilen → Paket importieren**. Sounds, die schon da sind, werden übersprungen.
- Discord erlaubt ohne Nitro nur 10 MB pro Datei. Größere Pakete am besten über einen Cloud-Ordner teilen.

## 6e. Warnungen

Das Soundboard warnt links unter „Geräte“, wenn:
- VB-Cable fehlt (mit Button zur Download-Seite),
- „CABLE Input“ als Windows-Standardgerät eingestellt ist (dann landet z. B. Spielsound im Call),
- „CABLE Output“ oder „Stereomix“ als Mikrofon gewählt ist.

## 7. Probleme?

| Problem | Lösung |
|---|---|
| „VB-Cable wurde nicht gefunden“ | VB-Cable als Administrator installieren, PC neu starten |
| Andere hören keine Sounds | In Discord die Rauschunterdrückung ausschalten, Eingabeempfindlichkeit prüfen |
| Ich höre meine eigene Stimme | Bei „Kopfhörer“ darf nicht CABLE gewählt sein; in Windows unter Sound › Aufnahme › CABLE Output › Abhören muss „Dieses Gerät als Wiedergabequelle verwenden“ **aus** sein |
| Knacksen | VB-Cable auf 48000 Hz stellen (siehe oben) |
| Hotkey geht nicht | Taste ist von einem anderen Programm belegt, also eine andere wählen |
| „Aufnahme war still“ | Läuft der Ton über das Windows-Standard-Ausgabegerät? Aufgenommen wird nur dieses |

## Projektaufbau (falls du selbst etwas ändern willst)

```
soundboard/
├─ package.json             Projekt- & Installer-Einstellungen
├─ main.js                  Fenster, globale Hotkeys, Dateien speichern
├─ preload.js               sichere Brücke zwischen main.js und Oberfläche
├─ renderer/
│  ├─ index.html            Aufbau der Oberfläche
│  ├─ style.css             Aussehen (Farben stehen ganz oben)
│  ├─ app.js                Logik der Oberfläche (inkl. Teilen & Updates)
│  ├─ audio-engine.js       das komplette Audio-Mischen
│  ├─ editor.js             Audio-Editor (Wellenform, Regler, Presets)
│  ├─ dsp.js                Effekte: Tempo, Pitch, EQ, Hall, Echo …
│  ├─ knob.js               Drehregler
│  ├─ system-capture.js     PC-Sound aufnehmen / Replay-Puffer
│  └─ recorder-worklet.js   Hilfsdatei für die Aufnahme
├─ build/icon.ico           App-Icon (einfach durch ein eigenes ersetzen)
└─ .github/workflows/       baut & veröffentlicht den Installer auf GitHub
```
