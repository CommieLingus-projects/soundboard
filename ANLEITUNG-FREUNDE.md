# 🎛️ Soundboard – Installation

## 1. VB-Cable installieren (einmalig)
1. **vb-audio.com/Cable** öffnen, VB-CABLE herunterladen und das ZIP entpacken.
2. Rechtsklick auf **`VBCABLE_Setup_x64.exe`** und **Als Administrator ausführen**.
3. **Nur einmal** auf **„Install Driver“** klicken.
4. **PC neu starten.**

## 2. Soundboard installieren
1. **`Soundboard Setup.exe`** doppelklicken (die neueste Version gibt es immer unter https://github.com/CommieLingus-projects/soundboard/releases/latest).
2. Wenn Windows warnt („Der Computer wurde geschützt“), auf **Weitere Informationen** und dann **Trotzdem ausführen** klicken.

## 3. Soundboard einrichten (links im Programm)
- **Mikrofon:** dein Headset/Mikro
- **Call-Ausgang:** **CABLE Input**
- **Kopfhörer:** dein Headset, **nicht** CABLE

## 4. Discord einrichten
**Einstellungen → Sprache & Video:**
- **Eingabegerät:** **CABLE Output (VB-Audio Virtual Cable)**
- **Rauschunterdrückung:** aus (sonst filtert Discord die Sounds weg)
- **Echounterdrückung:** aus
- **Automatische Verstärkungsregelung:** aus

Das Soundboard muss laufen, während du in Discord bist, sonst hört dich keiner.

## 5. Bedienung
- **＋ Dateien:** Sounds hinzufügen (oder MP3s ins Fenster ziehen)
- **⏺ Aufnehmen:** nimmt auf, was gerade am PC läuft (z. B. ein YouTube-Video)
- **✎** am Button: zuschneiden und Effekte
- **⌨** am Button: Hotkey festlegen, z. B. eine Taste auf dem Ziffernblock

## 6. Sounds teilen
- **📦 Teilen** → Sounds auswählen → **Exportieren** → die `.soundpack`-Datei an Freunde schicken.
- Ein `.soundpack` bekommen? **Doppelklick** darauf, und die Sounds sind im Soundboard.

## 7. Updates
Links unten auf **„Nach Updates suchen“** klicken. Gibt es eine neue Version: **Herunterladen & installieren**, das Soundboard startet danach neu. Deine Sounds bleiben erhalten.

## Probleme?
- **Keiner hört mich:** Läuft das Soundboard? Ist in Discord „CABLE Output“ gewählt?
- **„VB-Cable nicht gefunden“:** VB-Cable installieren und neu starten.
- **Knacksen:** `Windows-Taste + R` drücken, `mmsys.cpl` eingeben und bei „CABLE Input“ (Tab Wiedergabe) und „CABLE Output“ (Tab Aufnahme) unter **Erweitert** jeweils **48000 Hz** einstellen.
- **Ich höre mich selbst:** Bei „Kopfhörer“ ist fälschlich CABLE gewählt.
- **Andere hören meinen Spielsound:** Das Soundboard zeigt links eine Warnung. `Windows-Taste + R` drücken, `mmsys.cpl` eingeben und mit Rechtsklick auf dein Headset **„Als Standardgerät festlegen“** und **„Als Standardkommunikationsgerät festlegen“** wählen.
