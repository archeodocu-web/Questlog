# Questlog für Foundry Virtual Tabletop V14

Questlog ist ein gemeinsames Gruppenarchiv mit fünf Bereichen:

- **Quests** – aktive und geplante Aufgaben mit abhakbaren Zielen und Belohnungen
- **Orte** – wichtige Schauplätze und ihre Beschreibungen
- **Personen** – NSC, Verbündete und Kontakte
- **Notizen** – gemeinsame Hinweise und Entdeckungen
- **Abgeschlossen** – erledigte Quests

Die Oberfläche ist deutschsprachig und im dunklen Fantasy-/Pergamentstil gestaltet.

## Berechtigungsmodell

Alle Spieler dürfen über die Questlog-Oberfläche Einträge in allen Bereichen erstellen, bearbeiten und löschen. Dafür sind **keine zusätzlichen Journal-Berechtigungen** erforderlich; das Modul verwendet keine Journal-Einträge.

Die dauerhafte Speicherung erfolgt als Welt-Einstellung. Weil Foundry Welt-Einstellungen regulär durch den GM verwaltet, nimmt der aktive GM-Client die Änderungsanfragen über den Modul-Socket entgegen und speichert sie automatisch. Anschließend wird der aktualisierte Datenstand an die verbundenen Clients übertragen. Der GM muss dafür während der Spielsitzung online sein, aber keine Einträge verwalten oder Änderungen einzeln bestätigen.

Wenn kein GM-Client online ist, können Änderungen nicht gespeichert werden. Bei gleichzeitiger Bearbeitung desselben Eintrags gilt die zuletzt beim GM eingegangene Speicherung.

## Installation

1. Foundry VTT beenden oder den Datenordner öffnen.
2. Den Ordner **`questlog`** aus diesem ZIP nach `Data/modules/` kopieren.
3. Prüfen, dass `Data/modules/questlog/module.json` direkt existiert. Es darf keinen zusätzlichen verschachtelten `questlog`-Ordner geben.
4. Foundry VTT starten und die Welt öffnen.
5. Unter **Einstellungen → Module verwalten** das Modul **Questlog** aktivieren.
6. Unter **Einstellungen → Questlog öffnen** das Questlog öffnen mit O!!!

Alternativ kann es nach Aktivierung über die Entwicklerkonsole mit `game.questlog.open()` geöffnet werden.

## Datensicherung

Über **Export** kann jeder Nutzer den aktuellen Questlog-Datenstand als JSON-Datei herunterladen. Bewahre diese Datei als zusätzliche Sicherung auf.

<img width="3440" height="1440" alt="grafik" src="https://github.com/user-attachments/assets/cc33f70c-bfc2-47ce-bf81-1a07bfc16489" />

