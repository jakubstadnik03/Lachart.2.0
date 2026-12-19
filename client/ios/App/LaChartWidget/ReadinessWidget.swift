//
//  ReadinessWidget.swift
//  LaChartWidget
//
//  Morning readiness on the Home and Lock Screen: the 0–100 score, its verdict
//  and today's intensity ceiling from the athlete's lactate thresholds
//  ("Bike: easy, below LT1 · 318 W").
//
//  The app computes everything (client/src/utils/morningReadiness.js) and
//  writes it, already translated, through LaChartShared.setReadiness into its
//  own App Group key — separate from the Today's Training cache, so neither
//  write erases the other. A reading from an earlier day is not shown as
//  today's: the widget asks to open the app instead.
//

import WidgetKit
import SwiftUI

// MARK: - Data

struct ReadinessSnapshot: Codable {
    let score: Int
    let band: String            // "ready" | "steady" | "easy"
    let title: String           // "Readiness", translated
    let bandLabel: String       // "Easy day", translated
    let ceilingLabel: String?   // "Bike: easy, below LT1", translated
    let ceilingValue: String?   // "318 W"
    let markers: String?        // "RHR 86 ▲78% · Form −55"
    let dateKey: String         // local YYYY-MM-DD the reading is for
    let openHint: String?       // "Open LaChart for today", translated

    static let preview = ReadinessSnapshot(
        score: 72, band: "steady", title: "Readiness", bandLabel: "Train to plan",
        ceilingLabel: "Bike: easy parts below LT1", ceilingValue: "318 W",
        markers: "HRV 64 · Sleep 7h40 · Form +2", dateKey: "", openHint: "Open LaChart for today"
    )
}

enum ReadinessStorage {
    static let key = "lachart_readiness_v1"

    static func load() -> ReadinessSnapshot? {
        guard let data = UserDefaults(suiteName: SharedStorage.appGroupId)?.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(ReadinessSnapshot.self, from: data)
    }

    static func todayKey(_ date: Date = Date()) -> String {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = .current
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: date)
    }
}

// MARK: - Timeline

struct ReadinessEntry: TimelineEntry {
    let date: Date
    let snapshot: ReadinessSnapshot?
    /// The stored reading is from today. Yesterday's score is not today's.
    let isCurrent: Bool
}

struct ReadinessProvider: TimelineProvider {
    func placeholder(in context: Context) -> ReadinessEntry {
        ReadinessEntry(date: Date(), snapshot: .preview, isCurrent: true)
    }
    func getSnapshot(in context: Context, completion: @escaping (ReadinessEntry) -> Void) {
        completion(context.isPreview ? placeholder(in: context) : makeEntry(at: Date()))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<ReadinessEntry>) -> Void) {
        let now = Date()
        var entries = [makeEntry(at: now)]
        // At midnight the reading becomes yesterday's — redraw then, not an
        // hour into the new day.
        let midnight = Calendar.current.startOfDay(for: now.addingTimeInterval(86_400))
        entries.append(makeEntry(at: midnight))
        completion(Timeline(entries: entries, policy: .after(midnight.addingTimeInterval(3600))))
    }
    private func makeEntry(at date: Date) -> ReadinessEntry {
        let snap = ReadinessStorage.load()
        let current = snap.map { $0.dateKey == ReadinessStorage.todayKey(date) } ?? false
        return ReadinessEntry(date: date, snapshot: snap, isCurrent: current)
    }
}

// MARK: - Colours (match the in-app readiness slide)

private func bandGradient(_ band: String, score: Int) -> [Color] {
    switch band {
    case "ready":  return [Color(red: 0.06, green: 0.73, blue: 0.51), Color(red: 0.20, green: 0.83, blue: 0.60)]
    case "steady": return [Color(red: 0.49, green: 0.42, blue: 0.94), Color(red: 0.65, green: 0.71, blue: 0.99)]
    default:
        return score < 35
            ? [Color(red: 0.94, green: 0.27, blue: 0.27), Color(red: 0.98, green: 0.45, blue: 0.09)]
            : [Color(red: 0.96, green: 0.62, blue: 0.04), Color(red: 0.98, green: 0.45, blue: 0.09)]
    }
}

private func bandText(_ band: String, score: Int, scheme: ColorScheme) -> Color {
    if scheme == .dark { return bandGradient(band, score: score)[1] }
    switch band {
    case "ready":  return Color(red: 0.02, green: 0.47, blue: 0.34)
    case "steady": return Color(red: 0.37, green: 0.40, blue: 0.56)
    default:       return score < 35 ? Color(red: 0.73, green: 0.11, blue: 0.11) : Color(red: 0.71, green: 0.33, blue: 0.04)
    }
}

// MARK: - Views

private struct ScoreRing: View {
    let score: Int
    let colors: [Color]
    let size: CGFloat
    let line: CGFloat

    var body: some View {
        ZStack {
            Circle().stroke(Color.primary.opacity(0.10), lineWidth: line)
            Circle()
                .trim(from: 0, to: CGFloat(max(0, min(100, score))) / 100)
                .stroke(AngularGradient(colors: colors + [colors[0]], center: .center),
                        style: StrokeStyle(lineWidth: line, lineCap: .round))
                .rotationEffect(.degrees(-90))
            Text("\(score)")
                .font(.system(size: size * 0.36, weight: .heavy, design: .rounded))
                .monospacedDigit()
        }
        .frame(width: size, height: size)
    }
}

private struct OpenAppHint: View {
    let text: String
    var body: some View {
        VStack(spacing: 4) {
            Image(systemName: "sunrise.fill").font(.system(size: 18, weight: .semibold))
            Text(text).font(.system(size: 11, weight: .semibold)).multilineTextAlignment(.center)
        }
        .foregroundColor(.secondary)
    }
}

private struct SmallReadinessView: View {
    @Environment(\.colorScheme) private var scheme
    let entry: ReadinessEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text((entry.snapshot?.title ?? "Readiness").uppercased())
                .font(.system(size: 9, weight: .heavy))
                .tracking(0.5)
                .foregroundColor(Color(red: 0.37, green: 0.40, blue: 0.71))

            if let s = entry.snapshot, entry.isCurrent {
                HStack(spacing: 10) {
                    ScoreRing(score: s.score, colors: bandGradient(s.band, score: s.score), size: 52, line: 6)
                    Text(s.bandLabel)
                        .font(.system(size: 14, weight: .bold))
                        .foregroundColor(bandText(s.band, score: s.score, scheme: scheme))
                        .lineLimit(2)
                        .minimumScaleFactor(0.8)
                }
                Spacer(minLength: 0)
                if let label = s.ceilingLabel, let value = s.ceilingValue {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(label)
                            .font(.system(size: 10, weight: .medium))
                            .foregroundColor(.secondary)
                            .lineLimit(2)
                        Text(value)
                            .font(.system(size: 15, weight: .heavy))
                            .monospacedDigit()
                    }
                } else if let markers = s.markers {
                    Text(markers)
                        .font(.system(size: 10, weight: .medium))
                        .foregroundColor(.secondary)
                        .lineLimit(2)
                }
            } else {
                Spacer(minLength: 0)
                HStack { Spacer(); OpenAppHint(text: entry.snapshot?.openHint ?? "Open LaChart for today"); Spacer() }
                Spacer(minLength: 0)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

@available(iOSApplicationExtension 16.0, *)
private struct CircularReadinessView: View {
    let entry: ReadinessEntry
    var body: some View {
        if let s = entry.snapshot, entry.isCurrent {
            Gauge(value: Double(s.score), in: 0...100) {
                Text("RDY")
            } currentValueLabel: {
                Text("\(s.score)").monospacedDigit()
            }
            .gaugeStyle(.accessoryCircularCapacity)
        } else {
            ZStack {
                AccessoryWidgetBackground()
                Image(systemName: "sunrise.fill")
            }
        }
    }
}

@available(iOSApplicationExtension 16.0, *)
private struct RectangularReadinessView: View {
    let entry: ReadinessEntry
    var body: some View {
        if let s = entry.snapshot, entry.isCurrent {
            VStack(alignment: .leading, spacing: 1) {
                Text("\(s.title) \(s.score) · \(s.bandLabel)")
                    .font(.system(size: 14, weight: .bold))
                    .widgetAccentable()
                    .lineLimit(1)
                if let label = s.ceilingLabel, let value = s.ceilingValue {
                    Text("\(label) \(value)").font(.system(size: 12)).lineLimit(2)
                } else if let markers = s.markers {
                    Text(markers).font(.system(size: 12)).lineLimit(2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            Text(entry.snapshot?.openHint ?? "Open LaChart for today")
                .font(.system(size: 13, weight: .semibold))
        }
    }
}

struct ReadinessWidgetView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var colorScheme
    let entry: ReadinessEntry

    var body: some View {
        content
            .widgetURL(URL(string: "com.lachart.app://open"))
            .modifier(ReadinessBackground(colorScheme: colorScheme, isAccessory: isAccessory))
    }

    private var isAccessory: Bool {
        if #available(iOSApplicationExtension 16.0, *) {
            switch family {
            case .accessoryCircular, .accessoryRectangular, .accessoryInline: return true
            default: return false
            }
        }
        return false
    }

    @ViewBuilder
    private var content: some View {
        if #available(iOSApplicationExtension 16.0, *) {
            switch family {
            case .accessoryCircular:    CircularReadinessView(entry: entry)
            case .accessoryRectangular: RectangularReadinessView(entry: entry)
            case .accessoryInline:
                if let s = entry.snapshot, entry.isCurrent {
                    Text("\(s.score) · \(s.bandLabel)")
                } else {
                    Text(entry.snapshot?.openHint ?? "Open LaChart")
                }
            default: SmallReadinessView(entry: entry)
            }
        } else {
            SmallReadinessView(entry: entry)
        }
    }
}

private struct ReadinessBackground: ViewModifier {
    let colorScheme: ColorScheme
    let isAccessory: Bool

    func body(content: Content) -> some View {
        if #available(iOS 17.0, *) {
            if isAccessory {
                content.containerBackground(.clear, for: .widget)
            } else {
                content.containerBackground(LaChartColor.surface(colorScheme), for: .widget)
            }
        } else {
            content.background(isAccessory ? Color.clear : LaChartColor.surface(colorScheme))
        }
    }
}

// MARK: - Widget

struct ReadinessWidget: Widget {
    let kind: String = "ReadinessWidget"

    private var families: [WidgetFamily] {
        if #available(iOSApplicationExtension 16.0, *) {
            return [.systemSmall, .accessoryCircular, .accessoryRectangular, .accessoryInline]
        }
        return [.systemSmall]
    }

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: ReadinessProvider()) { entry in
            ReadinessWidgetView(entry: entry)
        }
        .configurationDisplayName("Readiness")
        .description("Your morning readiness and today's intensity ceiling from your lactate thresholds.")
        .supportedFamilies(families)
        .contentMarginsDisabled()
    }
}
