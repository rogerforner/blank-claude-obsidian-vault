// ocr.swift: texto de una imagen (foto de una hoja impresa o manuscrita) con el OCR de macOS (Vision), en local.
// Uso: xcrun swift sistema/seudonimo/ocr.swift <imagen>. Una linea por renglon, de arriba abajo. Salida 1 si no puede leerla.
import Foundation
import Vision
import ImageIO

let args = CommandLine.arguments
guard args.count == 2, let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: args[1]) as CFURL, nil),
      let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
  FileHandle.standardError.write("no se puede abrir la imagen\n".data(using: .utf8)!); exit(1)
}
// Orientacion EXIF (fotos del movil)
var orient = CGImagePropertyOrientation.up
if let p = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any], let o = p[kCGImagePropertyOrientation] as? UInt32,
   let v = CGImagePropertyOrientation(rawValue: o) { orient = v }
// Fondo blanco: una imagen con transparencia (PNG de un PDF) se leeria como negro sobre negro
let w = img.width, h = img.height
guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { exit(1) }
ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1)); ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
guard let plana = ctx.makeImage() else { exit(1) }
let req = VNRecognizeTextRequest()
req.recognitionLevel = .accurate
req.usesLanguageCorrection = true
req.recognitionLanguages = ["es-ES", "ca-ES", "en-US"]
do { try VNImageRequestHandler(cgImage: plana, orientation: orient, options: [:]).perform([req]) } catch {
  FileHandle.standardError.write("el OCR ha fallado\n".data(using: .utf8)!); exit(1)
}
let obs = (req.results ?? []).sorted { a, b in
  abs(a.boundingBox.midY - b.boundingBox.midY) > 0.01 ? a.boundingBox.midY > b.boundingBox.midY : a.boundingBox.minX < b.boundingBox.minX
}
var lineas: [String] = []
var ultimaY: CGFloat = -1
for o in obs {
  guard let t = o.topCandidates(1).first?.string else { continue }
  if ultimaY >= 0 && abs(o.boundingBox.midY - ultimaY) <= 0.01, !lineas.isEmpty { lineas[lineas.count - 1] += "  " + t } else { lineas.append(t) }
  ultimaY = o.boundingBox.midY
}
print(lineas.joined(separator: "\n"))
