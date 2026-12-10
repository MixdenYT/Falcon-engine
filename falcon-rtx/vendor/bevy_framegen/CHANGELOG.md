# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.1](https://git.connected-rails.org/Connected-Rails/bevy_framegen/compare/v0.1.0...v0.1.1) - 2026-11-23

### Fixed

- *(upscaling)* draw lights and transmission where the world is ([#11](https://git.connected-rails.org/Connected-Rails/bevy_framegen/pulls/11))

## [0.1.0](https://git.connected-rails.org/Connected-Rails/bevy_framegen/releases/tag/v0.1.0) - 2026-11-22

### Added

- `Upscaling`: temporal upscaling and anti-aliasing of a camera with AMD FSR 3.1 or NVIDIA DLSS Super
  Resolution, on Vulkan and DirectX 12.
- `FrameGeneration`: generated frames between the rendered ones with AMD FSR 3.1 or NVIDIA DLSS Frame
  Generation (multi frame generation included), presented evenly spaced by a thread of its own,
  without moving the user interface.
- `FrameGenSupport` says what runs on this machine, `FrameGenerationStats` what was presented.
