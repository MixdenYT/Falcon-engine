//! Errors.

use std::fmt;

use crate::technique::ActiveTechnique;

/// Anything that can go wrong setting up or running an upscaler or a frame generator.
#[derive(Debug)]
#[non_exhaustive]
pub enum FrameGenError {
    /// The crate was built without the cargo feature of a technique.
    NotCompiledIn(ActiveTechnique),
    /// The device lacks wgpu features FSR needs.
    MissingFeatures(wgpu::Features),
    /// The window's surface could not be taken over.
    Surface(String),
    /// Building failed before any technique had a say.
    Build(String),
    /// FSR refused.
    Fsr {
        /// What was being done.
        what: &'static str,
        /// Why not.
        message: String,
    },
    /// DLSS cannot run here.
    DlssUnavailable(String),
    /// [`DlssSettings::project_id`](crate::DlssSettings::project_id) is not a UUID.
    DlssProjectId(String),
    /// NGX, which DLSS runs on, refused.
    Dlss {
        /// What was being done.
        what: &'static str,
        /// The `NVSDK_NGX_Result`.
        code: u32,
        /// What that means.
        reason: &'static str,
    },
}

impl fmt::Display for FrameGenError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotCompiledIn(technique) => {
                write!(
                    f,
                    "bevy_framegen was built without support for {technique:?}"
                )
            }
            Self::MissingFeatures(features) => {
                write!(f, "the device lacks wgpu features: {features:?}")
            }
            Self::Surface(error) => write!(f, "the window's surface: {error}"),
            Self::Build(error) => write!(f, "building: {error}"),
            Self::DlssUnavailable(why) => write!(f, "{why}"),
            Self::DlssProjectId(id) => write!(f, "the DLSS project id '{id}' is not a UUID"),
            Self::Dlss { what, code, reason } => write!(f, "{what}: {reason} ({code:#010x})"),
            Self::Fsr { what, message } => write!(f, "FSR, {what}: {message}"),
        }
    }
}

impl std::error::Error for FrameGenError {}
