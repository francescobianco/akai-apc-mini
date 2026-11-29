// Sintetizzatore per src/piano.js: legge comandi da stdin e suona con il
// banco General MIDI integrato in macOS.
//   on <nota> <velocity> | off <nota> | cc <num> <valore> | bend <0..16383> | vol <0..1>
import AVFoundation

let bank = URL(fileURLWithPath: "/System/Library/Components/CoreAudio.component/Contents/Resources/gs_instruments.dls")
let program = UInt8(CommandLine.arguments.dropFirst().first ?? "0") ?? 0

let engine = AVAudioEngine()
let sampler = AVAudioUnitSampler()
engine.attach(sampler)
engine.connect(sampler, to: engine.mainMixerNode, format: nil)

do {
    try engine.start()
    try sampler.loadSoundBankInstrument(at: bank, program: program,
                                        bankMSB: 0x79 /* banco melodico GM */,
                                        bankLSB: 0)
} catch {
    FileHandle.standardError.write("errore audio: \(error)\n".data(using: .utf8)!)
    exit(1)
}

setbuf(stdout, nil)
print("ready")

while let line = readLine() {
    let p = line.split(separator: " ")
    guard let cmd = p.first else { continue }
    let a = p.count > 1 ? UInt8(p[1]) ?? 0 : 0
    let b = p.count > 2 ? UInt8(p[2]) ?? 0 : 0
    switch cmd {
    case "on": sampler.startNote(a, withVelocity: b, onChannel: 0)
    case "off": sampler.stopNote(a, onChannel: 0)
    case "cc": sampler.sendController(a, withValue: b, onChannel: 0)
    case "bend": sampler.sendPitchBend(UInt16(p.count > 1 ? p[1] : "8192") ?? 8192, onChannel: 0)
    case "vol": engine.mainMixerNode.outputVolume = Float(p.count > 1 ? p[1] : "1") ?? 1
    default: break
    }
}
