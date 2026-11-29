// Oscillatore per src/wave.js: suona la stessa forma d'onda disegnata sulla griglia.
// Legge comandi da stdin:
//   wave <0..7> | freq <Hz> | amp <0..1> | vol <0..1> | mute <0|1>
// Frequenza e ampiezza vengono smussate campione per campione, così muovere i fader non fa click.
import AVFoundation

final class Params {
    var wave = 0
    var freq = 440.0
    var amp = 1.0
    var vol = 1.0
    var muted = false
}
let params = Params()

func frac(_ x: Double) -> Double { x - x.rounded(.down) }

// Stesso rumore "sample and hold" di wave.js.
func noise(_ n: Double) -> Double {
    let x = sin(n * 12.9898) * 43758.5453
    return 2 * frac(x) - 1
}

// Le stesse forme d'onda di wave.js, nello stesso ordine; ph è la fase in cicli.
func sample(_ wave: Int, _ ph: Double) -> Double {
    let f = frac(ph)
    switch wave {
    case 0: return sin(2 * .pi * ph)
    case 1: return f < 0.5 ? 1 : -1
    case 2: return 1 - 4 * abs(f - 0.5)
    case 3: return 2 * f - 1
    case 4: return 1 - 2 * f
    case 5: return f < 0.25 ? 1 : -1
    case 6: return 2 * abs(sin(.pi * ph)) - 1
    case 7: return noise((ph * 4).rounded(.down))
    default: return 0
    }
}

let engine = AVAudioEngine()
let sampleRate = engine.outputNode.inputFormat(forBus: 0).sampleRate
let format = AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 1)!

var phase = 0.0 // in cicli; la parte intera serve al rumore
var freq = params.freq
var amp = 0.0
let headroom = 0.25 // le forme quadre sono molto più forti della sinusoide

let source = AVAudioSourceNode(format: format) { _, _, frameCount, bufferList in
    let out = UnsafeMutableAudioBufferListPointer(bufferList)[0].mData!.assumingMemoryBound(to: Float.self)
    let targetAmp = params.muted ? 0 : params.amp * params.vol * headroom
    let wave = params.wave
    for i in 0..<Int(frameCount) {
        freq += (params.freq - freq) * 0.001
        amp += (targetAmp - amp) * 0.002
        phase += freq / sampleRate
        if phase > 1_000_000 { phase -= 1_000_000 }
        out[i] = Float(amp * sample(wave, phase))
    }
    return noErr
}

engine.attach(source)
engine.connect(source, to: engine.mainMixerNode, format: format)
do {
    try engine.start()
} catch {
    FileHandle.standardError.write("errore audio: \(error)\n".data(using: .utf8)!)
    exit(1)
}

setbuf(stdout, nil)
print("ready")

while let line = readLine() {
    let p = line.split(separator: " ").map(String.init)
    guard p.count == 2, let v = Double(p[1]) else { continue }
    switch p[0] {
    case "wave": params.wave = Int(v)
    case "freq": params.freq = v
    case "amp": params.amp = v
    case "vol": params.vol = v
    case "mute": params.muted = v != 0
    default: break
    }
}
