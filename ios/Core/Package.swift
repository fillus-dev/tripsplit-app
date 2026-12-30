// swift-tools-version:5.9
import PackageDescription

// Everything but the reading of pictures is plain Foundation, so it builds and is tested on Linux as well as in Xcode.
let package = Package(
    name: "TripSplitCore",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "TripSplitCore", targets: ["TripSplitCore"])],
    targets: [
        .target(name: "TripSplitCore"),
        .testTarget(name: "TripSplitCoreTests", dependencies: ["TripSplitCore"]),
    ]
)
