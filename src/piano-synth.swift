// Sintetizzatore per src/piano.js: legge comandi da stdin e suona con il
// banco General MIDI integrato in macOS. Ha quattro campionatori indipendenti,
// ognuno con il proprio volume (<src>): 0 = piano dal vivo, 1 = piano del loop,
// 2 = batteria dal vivo, 3 = batteria del loop.
//   on <src> <nota> <velocity> | off <src> <nota> | cc <src> <num> <valore>
//   bend <src> <0..16383> | gain <src> <0..1> | vol <0..1>
import AVFoundation

let bank = URL(fileURLWithPath: "/System/Library/Components/CoreAudio.component/Contents/Resources/gs_instruments.dls")
let program = UInt8(CommandLine.arguments.dropFirst().first ?? "0") ?? 0

let engine = AVAudioEngine()
let samplers = (0..<4).map { _ in AVAudioUnitSampler() }
let percussion: Set<Int> = [2, 3]
for sampler in samplers {
    engine.attach(sampler)
    engine.connect(sampler, to: engine.mainMixerNode, format: nil)
}

do {
    try engine.start()
    for (i, sampler) in samplers.enumerated() {
        // 0x79 = banco melodico GM, 0x78 = banco percussioni GM (kit standard).
        try sampler.loadSoundBankInstrument(at: bank, program: percussion.contains(i) ? 0 : program,
                                            bankMSB: percussion.contains(i) ? 0x78 : 0x79,
                                            bankLSB: 0)
    }
} catch {
    FileHandle.standardError.write("errore audio: \(error)\n".data(using: .utf8)!)
    exit(1)
}

setbuf(stdout, nil)
print("ready")

while let line = readLine() {
    let p = line.split(separator: " ").map(String.init)
    guard let cmd = p.first else { continue }
    let arg = { (i: Int) -> String in p.count > i ? p[i] : "0" }
    if cmd == "vol" {
        engine.mainMixerNode.outputVolume = Float(arg(1)) ?? 1
        continue
    }
    guard let src = Int(arg(1)), samplers.indices.contains(src) else { continue }
    let sampler = samplers[src]
    switch cmd {
    case "on": sampler.startNote(UInt8(arg(2)) ?? 0, withVelocity: UInt8(arg(3)) ?? 0, onChannel: 0)
    case "off": sampler.stopNote(UInt8(arg(2)) ?? 0, onChannel: 0)
    case "cc": sampler.sendController(UInt8(arg(2)) ?? 0, withValue: UInt8(arg(3)) ?? 0, onChannel: 0)
    case "bend": sampler.sendPitchBend(UInt16(arg(2)) ?? 8192, onChannel: 0)
    case "gain": sampler.volume = Float(arg(2)) ?? 1
    default: break
    }
}
