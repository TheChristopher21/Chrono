# Neues Admin-Dashboard lokal fertiggestellt - 25. November 2026

Die vier vereinbarten Punkte sind umgesetzt und lokal geprüft: regulärer Zugang für Firmenadmins, DE-/EN-Übersetzungen, Hauptabläufe mit echter lokaler Datenbank und begrenzte Datenabfragen für grössere Firmen. Es wurde nichts veröffentlicht und keine Verbindung zum Live-Server hergestellt.

## Zugang und Startseite

- Berechtigte `ROLE_ADMIN`- und `ROLE_SUPERADMIN`-Konten dürfen `/admin/dashboard-neu` und die zugehörigen Mitarbeiterprofile öffnen. Plattformmenü, Launcher, Direktlinks und wiederhergestellte Arbeitsbereiche verwenden dieselben Berechtigungen.
- Bestehende Firmenadmins ohne `adminDashboardWorkspace`-Eintrag erben ihre wirksame `adminDashboard`-Berechtigung. Eine ausdrückliche Sperre bleibt erhalten; ungültige Werte werden gesperrt. Die neue Berechtigung kann die bisherige nicht erhöhen.
- Firmenadmins starten bei einer Anmeldung ohne ausdrückliches anderes Ziel im neuen Dashboard. Bei gesperrtem neuem und freigegebenem klassischem Dashboard bleibt das klassische Startziel. Superadmins starten weiterhin in der Firmenverwaltung und wählen eine Firma; Firmenadmins arbeiten mit ihrer eigenen Firma.
- `VIEW` sperrt Änderungen in Übersicht, Antragscenter, Kalender, Zeitprüfung und Mitarbeiterprofil. Die klassische Oberfläche behält ihre eigene Berechtigung. Ein Konto mit klassischem `MANAGE` und neuem `VIEW` kann deshalb die klassische Oberfläche weiterhin bearbeiten, während das neue Dashboard nur lesbar ist.
- Die tatsächlichen lokalen Browserprüfungen bestätigen den neuen Standardstart, den klassischen Standardstart bei ausdrücklicher Sperre sowie deaktivierte Entscheidungen und Bearbeitung in beiden VIEW-Konstellationen.
- Verweigerte Urlaubsänderungen und Korrekturentscheidungen liefern HTTP 403. Krankmeldungen für andere Personen benötigen Dashboard-Verwaltungsrechte; eigene Krankmeldungen bleiben möglich. Der Datenbankdurchlauf hatte hier fehlerhafte Statusantworten und einen fehlenden Berechtigungscheck aufgedeckt; beides ist korrigiert und durch MockMVC-Tests abgesichert.

## Sprache und Bedienung

- 216 Texte der neuen Dashboard-/Antragsbereiche sind auf Deutsch und Englisch verfügbar, einschliesslich dynamischer Problemarten, Fehler und Urlaubskonto. Fehlende gemeinsame Beschriftungen wurden ergänzt.
- Arbeitsbereich-Titel, inaktive und kürzlich geschlossene Tabs sowie Launcher-Bereiche folgen der Sprache. Tab-IDs, Reihenfolge, Anheftungen, aktuelle Route und zwischengespeicherte Ansichten bleiben erhalten; ausdrückliche eigene Titel werden beibehalten.
- Der gemeinsame Layouteditor übersetzt seine 18 Beschriftungen, Statusangaben und Grössenoptionen. Individuelle Label-Overrides funktionieren weiter. Kalender-Feiertagsmarker und der Wochentag des neuen Dashboard-Headers folgen ebenfalls der Sprache.
- Im echten Browser wurde EN → DE → EN im Antragscenter geprüft: Kommentarentwurf und aktuelle Route bleiben erhalten, die Tab-Titel wechseln korrekt. Zusätzlich sichern Integrationstests mit echten Providern die identischen Formularfelder und Entwürfe in zwei Arbeitsbereichen ab.
- Kalender- und Druckdialoge besitzen zugängliche Rollen und eindeutige Titel, Anfangsfokus, Tab-/Shift+Tab-Begrenzung und Fokus-Rückgabe. Escape schliesst bei verschachtelter Löschbestätigung nur die Bestätigung. Die bestehende globale `ModalOverlay`-Komponente wurde dafür nicht verändert.
- Sechs Hauptbereiche wurden bei 1440 × 900 und 390 × 844 Pixeln jeweils in Hell- und Dunkelmodus aufgerufen: 24 Kombinationen ohne horizontales Überlaufen der Seite. Die mobilen Entscheidungsbuttons lagen bei der Prüfung vollständig innerhalb der 844 Pixel hohen Ansicht. Screenshots von Übersicht, Anträgen und Kalender wurden visuell kontrolliert.

## Tatsächliche Abläufe mit lokaler MySQL-Datenbank

Verwendet wurde eine neue Kopie des vorhandenen synthetischen Testbestands: `chrono_dashboard_completion_20261125` auf `127.0.0.1:13325`, Backend auf `18094`/Management `18095`, Vite auf `localhost:5178`. Alle neuen Personen und Vorgänge sind synthetisch. Externer Mailversand war durch den lokalen SMTP-Endpunkt ausgeschlossen; PMS-Outbox und PMS-Alerts waren deaktiviert.

| Ablauf über die Oberfläche | Bestätigung in API und Datenbank |
| --- | --- |
| Zweitägigen Urlaubsantrag genehmigen | HTTP 200, Entscheidungsnotiz gespeichert; Resturlaub 25 → 23 Tage |
| Anderen Urlaubsantrag ablehnen | HTTP 200, Ablehnungsnotiz gespeichert; kein Urlaubsabzug |
| Zwei zusammengehörige Tagesstempel genehmigen | HTTP 200; 08:00–17:30 ergibt 570 Arbeitsminuten, 510 Sollminuten und +60 Minuten; beide Anträge genehmigt, ursprünglicher Tagesverlauf und Tagesnotiz erhalten |
| Zwei getrennte Urlaubszeiträume gemeinsam anlegen | 07.–08.12. ganztags plus 10.12. halbtags gespeichert und direkt genehmigt; Resturlaub danach 20,5 Tage; Eingabedialog bleibt wie vorgesehen für weitere Eingaben offen |
| Vollen Krankheitstag anlegen | HTTP 201; Tag ohne Stempel hat danach 0 Sollminuten und 0 Differenz |
| Krankheit auf anderen Tag und halbtags ändern | HTTP 200; ursprünglicher Tag wieder 510 Sollminuten, halber Krankheitstag 255 Sollminuten |
| Löschbestätigung abbrechen und anschliessend bestätigen | Escape erhält den Bearbeitungsdialog mit Fokus am Löschbutton; bestätigtes Löschen HTTP 200, Krankmeldung entfernt und Sollstunden wiederhergestellt |
| Tatsächliche Teamdaten filtern | Backend-Feld `department` wird verwendet; Team «Beratung» bietet nur die dazugehörige Testperson an |
| Leserechte prüfen | Beide VIEW-Konstellationen im Browser gesperrt; tatsächliche VIEW-API-Schreibversuche liefern HTTP 403 und verändern keine Daten |
| Fremde Firma oder ungültigen Zeitbereich anfragen | Fremde Person HTTP 403; umgekehrter oder überlanger Zeitraum HTTP 400 |

Der echte Teamfilter war zuvor nur mit `departmentName`-Testdaten abgesichert. Das Backend liefert `department`; die Oberfläche unterstützt nun dieses tatsächliche Feld und bleibt zu älteren `departmentName`-Daten kompatibel. Die betroffenen Testdaten wurden auf das echte DTO umgestellt.

Die neue Sammelabfrage wurde für vier Personen-/Zeitraumkombinationen vollständig gegen die unveränderte bisherige Einzelpersonenberechnung verglichen, einschliesslich aller Tagesdaten, Stempel und Notizen. Dieser Vergleich wurde nach Entscheidungen sowie nach Anlegen, Ändern und Löschen der Krankheit wiederholt. Alle JSON-Ergebnisse waren identisch. Ein zusätzlicher expliziter Fall mit 08:00–12:00 und 12:30–17:00 bestätigt 510 Arbeitsminuten, 30 Pausenminuten und 0 Tagesdifferenz.

## Grössere Datenmengen und Zeitberichte

Die Lastfirma enthält 200 Mitarbeitende und 303'200 Stempelungen aus dem Zeitraum Januar 2024 bis November 2026. Die neue Oberfläche fordert beim Einstieg keine `all-summaries`-Historie mehr an. Die vorhandene Wochen-/Monatsabfrage lädt nur die benötigten Tage. Stempel, Tagesnotizen und genehmigte Urlaube werden gesammelt über die ausgewählten Personen gelesen; die gemeinsame Tagesberechnung und gespeicherte Zeitkonten werden nicht geändert.

| Lokale Abfrage, je drei Messungen | Ausgangsstand | Neue Abfrage | Unveränderte Antwortgrösse |
| --- | --- | --- | --- |
| Woche, 200 Personen / 1'400 Tagesdatensätze | 1'801–2'918 ms | 638–982 ms | 941'201 Bytes |
| Monat bis Stichtag, 200 Personen / 5'000 Tagesdatensätze | 1'372–1'803 ms | 562–938 ms | 4'440'801 Bytes |

Dies sind Vergleichsmessungen am lokalen Entwicklungsserver mit denselben synthetischen Daten, keine zugesicherte Produktionslatenz. Der tatsächliche grosse Dashboard-Einstieg war nach rund 3,4 Sekunden geladen. Ein Wochenwechsel wurde über die Oberfläche mit erneut passender, begrenzter Antwort für alle 200 Personen geprüft. Im Basisunternehmen erscheinen die nicht freigeschalteten Payroll-/Analytics-Links nicht.

Ein mehrjähriger Zeitbericht wurde über die Oberfläche als PDF erstellt. Es wurden ausschliesslich die gewählte Person und zwei nicht überlappende Abschnitte geladen: 25.12.2024–25.12.2025 und 26.12.2025–05.01.2026. Die Datenbank enthält dafür 269 erfasste Arbeitstage mit je neun Stunden; das 68-seitige PDF weist entsprechend 2'421 Stunden aus. Text, erste und letzte Seite wurden geprüft. Bei fehlgeschlagenem Nachladen erzeugt der Druckpfad kein unvollständiges PDF; der Druckdialog verhindert Mehrfachaktionen während der Erstellung.

## Erhalt bestehender Abrechnungen

Die 26 übernommenen Testabrechnungen und ihre Positionen in `payslip_earnings`, `payslip_deductions` und `payslip_employer_contribs` wurden vor und nach den Prüfungen deterministisch exportiert. Beide Exporte sind bytegleich, SHA-256:

`1c2f6491566763b0575a8218842848274e10a574917b8a251a02e322b1a25abd`

Die 17 vorhandenen lokalen PDF-Dateien dieser Belege behalten jeweils ihren ursprünglichen SHA-256-Wert. Die sechs Testpersonen aus der vorangegangenen Payroll-Prüfung behalten ihren gespeicherten Saldo von jeweils -45 Minuten. Die Dashboard-Änderung schreibt keine alten Abrechnungen oder Berechnungssnapshots um; die eigentliche Steuer-/Lohnberechnungslogik wurde nicht geändert. Dieser Vergleich betrifft ausschliesslich die lokale Testkopie. Live-Daten wurden nicht berührt.

## Automatische Prüfungen

- Vollständige Frontend-Suite: **761/761 Tests in 107 Dateien bestanden**. Nach der letzten reinen Datums-Lokalisierung wurden zusätzlich die **32 betroffenen Dashboard-/Sprach-/Datumsprüfungen** erfolgreich ausgeführt. Produktionsbuild des abschliessenden Quellstands erfolgreich.
- Vollständige Backend-Suite: **1'197 bestanden, 13 übersprungen**, keine Fehler bei insgesamt 1'210 Tests.
- Zehn der opt-in-Prüfungen wurden anschliessend mit echter lokaler MySQL-Datenbank ausgeführt: **3/3 Payroll-Rückrechnungs- und 7/7 Payroll-Grundlagen-Parallelitätstests bestanden**, ohne Fehler oder übersprungene Fälle. Sie verwendeten ausschliesslich zwei neue getrennte Prüfschemas, nicht die Datenbank mit den erhaltenen Abrechnungen. Beide enthalten nach dem automatischen Aufräumen keine Tabellen.
- Damit wurden insgesamt **1'207 unterschiedliche Backendtests erfolgreich geprüft**. Drei besondere Prüfungen gehören nicht zu diesem Lauf: separater PMS-Flyway-MySQL-Spezialfall, externer Backup-Prüfartefaktfall und Praxis-Stunden-Replay mit gesondertem Datenartefakt. Für diesen Auftrag wurden keine weiteren Serverdaten beschafft.
- Im ersten Frontend-Gesamtlauf unter gleichzeitiger hoher Testlast liefen zwei Tests in das bestehende Fünf-Sekunden-Limit. Der vollständige Lauf mit begrenzter Parallelität war erfolgreich; es wurde kein Test deaktiviert und kein Zeitlimit erhöht.

## Lokale Nachweise und Abschluss

Rohbelege liegen unter `output/playwright/dashboard-completion-20261125-*`: Formular-/Dialog-Snapshots, API-Vergleiche, tatsächliche Entscheidungen, Krankheitsschritte, Sprachwechsel, Layoutmatrix, Lastmessungen, Zeitbericht, Datenbank- und PDF-Bestandsvergleich sowie vollständige Test-/Buildlogs. Die zusätzlichen MySQL-Logs liegen unter `output/workspace-completion-payroll-*-mysql.log`.

Die vier vereinbarten Punkte sind fertiggestellt. Die zuvor dokumentierten fachlichen Payroll-Grenzen, insbesondere fehlende 2027-Tarife, werden dadurch nicht erweitert. Die für diesen Auftrag gestarteten Browser und lokalen Dienste wurden nach Abschluss beendet. Es wurde nichts gepusht, veröffentlicht oder live geschaltet.
