# Questlog für Foundry Virtual Tabletop V14

Questlog ist ein gemeinsames Gruppenarchiv mit fünf Bereichen:

- **Quests** – aktive und geplante Aufgaben mit abhakbaren Zielen und Belohnungen
- **Orte** – wichtige Schauplätze und ihre Beschreibungen
- **Personen** – NSC, Verbündete und Kontakte
- **Notizen** – gemeinsame Hinweise und Entdeckungen
- **Abgeschlossen** – erledigte Quests

Die Oberfläche ist deutschsprachig und im dunklen Fantasy-/Pergamentstil gestaltet. Jeder Eintrag kann zusätzlich ein Bild erhalten. Bilder werden in den Datenordner der aktuellen Welt hochgeladen und ihr Pfad wird im gemeinsamen Questlog-Datensatz gespeichert.

## Öffnen und Tastenkürzel

Nach Aktivierung lässt sich das Questlog auf drei Wegen öffnen:

1. Über **Einstellungen → Moduleinstellungen → Questlog öffnen**.
2. Über das frei belegbare Tastenkürzel im Foundry-Menü **Einstellungen → Steuerung → Questlog → Questlog öffnen**. Standardmäßig ist **O** vorbelegt; jeder Nutzer kann eine andere Taste oder Tastenkombination wählen.
3. Über ein Makro mit `game.questlog.open()`.

Das Tastenkürzel wird pro Nutzer gespeichert. Foundry zeigt Konflikte mit anderen Tastenkürzeln im Steuerungsmenü an.

## Bilder zu Einträgen

Im Bearbeitungsbereich eines Eintrags gibt es den Abschnitt **Bild**. Dafür stehen drei Wege zur Verfügung:

1. **Vom Computer hochladen** – PNG, JPG, WEBP, GIF oder AVIF bis 10 MB wird in den Weltordner `worlds/<Welt-ID>/questlog-images/` hochgeladen.
2. **Aus Ablage wählen** – öffnet Foundrys Dateibrowser. Bereits vorhandene Bilder können direkt verknüpft werden; sie werden nicht dupliziert oder erneut hochgeladen.
3. **Drag-and-drop** – ziehe eine Bilddatei vom Computer oder ein Bild aus einem Foundry-Journal direkt auf die Bildvorschau. Bei Journal-Einträgen werden Bildseiten sowie eingebettete Bilder in Textseiten unterstützt. Bei einem Journal mit mehreren Bildseiten wird die erste Bildseite verwendet.

Der Bildpfad wird im gemeinsamen Questlog-Datensatz gespeichert. Anschließend muss der Eintrag gespeichert werden, damit die Bildverknüpfung an alle Spieler übertragen wird. Für lokale Uploads gelten Foundrys Datei-Upload-Berechtigungen; das Verknüpfen einer bereits vorhandenen Datei benötigt keinen erneuten Upload.

Bereits vorhandene Einträge bleiben beim Upgrade erhalten. Das neue Datenmodell ergänzt lediglich einen optionalen Bildpfad.

## Berechtigungsmodell

Alle Spieler dürfen über die Questlog-Oberfläche Einträge in allen Bereichen erstellen, bearbeiten und löschen. Dafür sind **keine zusätzlichen Journal-Berechtigungen** erforderlich; das Modul verwendet keine Journal-Einträge.

Die dauerhafte Speicherung erfolgt als Welt-Einstellung. Weil Foundry Welt-Einstellungen regulär durch den GM verwaltet, nimmt der aktive GM-Client die Änderungsanfragen über den Modul-Socket entgegen und speichert sie automatisch. Anschließend wird der aktualisierte Datenstand an die verbundenen Clients übertragen. Der GM muss dafür während der Spielsitzung online sein, aber keine Einträge verwalten oder Änderungen einzeln bestätigen.

Wenn kein GM-Client online ist, können Änderungen nicht gespeichert werden. Bei gleichzeitiger Bearbeitung desselben Eintrags gilt die zuletzt beim GM eingegangene Speicherung.

## Installation

1. Foundry VTT beenden oder den Datenordner öffnen.
2. Den Ordner **`questlog`** aus diesem ZIP nach `Data/modules/` kopieren. Einen vorhandenen `questlog`-Ordner dabei ersetzen; die gespeicherten Welt-Daten bleiben davon getrennt.
3. Prüfen, dass `Data/modules/questlog/module.json` direkt existiert. Es darf keinen zusätzlichen verschachtelten `questlog`-Ordner geben.
4. Foundry VTT starten und die Welt öffnen.
5. Unter **Einstellungen → Module verwalten** das Modul **Questlog** aktivieren.
6. Unter **Einstellungen → Steuerung** das Tastenkürzel für **Questlog öffnen** festlegen.

## Datensicherung

Über **Export** kann jeder Nutzer den aktuellen Questlog-Datenstand als JSON-Datei herunterladen. Bewahre diese Datei als zusätzliche Sicherung auf. Bilder werden separat im Welt-Datenordner gespeichert; die JSON-Datei enthält nur deren Pfade.

## Entwicklungsstand

Version 0.3.0 ergänzt die Auswahl vorhandener Bilder über Foundrys Dateibrowser und Drag-and-drop für lokale Bilddateien sowie Journal-Bilder. Version 0.2.0 hatte bereits das konfigurierbare Foundry-Tastenkürzel, Bild-Uploads und eine überarbeitete Darstellung der Eintragsliste eingeführt. JavaScript-Syntax, Paketstruktur und Template-Markup wurden statisch geprüft. Ein Laufzeittest in einer echten Foundry-VTT-V14-Welt war in dieser Umgebung nicht möglich. Vor dem Einsatz in einer laufenden Kampagne sollte das Modul zuerst in einer Testwelt mit mindestens einem GM- und einem Spieler-Client geprüft werden.
