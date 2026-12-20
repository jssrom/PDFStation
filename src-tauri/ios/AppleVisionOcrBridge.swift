// Phase 6 — Apple App Store #2: On-Device Apple Vision Text Recognition (iOS 18+)
// Checks RecognizeTextRequest.supportedRecognitionLanguages at runtime for Arabic ('ar*')
// and falls back transparently to bundled Tesseract WASM on older iOS versions or unsupported devices.

import Foundation
#if canImport(Vision)
import Vision
#endif
#if canImport(UIKit)
import UIKit
#endif

public struct VisionOcrLinePayload: Codable {
    public let text: String
    public let x0: Double
    public let y0: Double
    public let x1: Double
    public let y1: Double
}

public struct VisionOcrCapabilitiesPayload: Codable {
    public let supported: Bool
    public let supportsArabic: Bool
    public let supportedLanguages: [String]
    public let engineName: String
}

public final class AppleVisionOcrBridge {
    /// Checks at runtime whether the device runs iOS 18+ Vision RecognizeTextRequest with Arabic support.
    public static func checkCapabilities() -> VisionOcrCapabilitiesPayload {
        #if canImport(Vision)
        if #available(iOS 18.0, macOS 15.0, *) {
            let request = RecognizeTextRequest()
            let langs = request.supportedRecognitionLanguages.map { $0.minimalIdentifier }
            let hasArabic = langs.contains { $0.lowercased().hasPrefix("ar") }
            return VisionOcrCapabilitiesPayload(
                supported: true,
                supportsArabic: hasArabic,
                supportedLanguages: langs,
                engineName: "Apple Vision (iOS 18 RecognizeTextRequest)"
            )
        }
        #endif
        return VisionOcrCapabilitiesPayload(
            supported: false,
            supportsArabic: false,
            supportedLanguages: [],
            engineName: "Tesseract WASM Fallback"
        )
    }

    @available(iOS 18.0, macOS 15.0, *)
    public static func recognizePngBytes(
        pngData: Data,
        imageWidthPx: Double,
        imageHeightPx: Double,
        preferredLanguages: [String]
    ) async throws -> [VisionOcrLinePayload] {
        #if canImport(Vision)
        var request = RecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        let available = Set(request.supportedRecognitionLanguages.map { $0.minimalIdentifier.lowercased() })
        let requested = preferredLanguages
            .filter { code in available.contains { $0.hasPrefix(code.lowercased()) } }
            .map { Locale.Language(identifier: $0) }
        if !requested.isEmpty {
            request.recognitionLanguages = requested
        }

        let observations = try await request.perform(on: pngData)
        return observations.compactMap { obs in
            guard let top = obs.topCandidates(1).first else { return nil }
            let box = obs.boundingBox.cgRect
            let x0 = box.minX * imageWidthPx
            let x1 = box.maxX * imageWidthPx
            let y0 = (1.0 - box.maxY) * imageHeightPx
            let y1 = (1.0 - box.minY) * imageHeightPx
            return VisionOcrLinePayload(text: top.string, x0: x0, y0: y0, x1: x1, y1: y1)
        }
        #else
        return []
        #endif
    }
}
