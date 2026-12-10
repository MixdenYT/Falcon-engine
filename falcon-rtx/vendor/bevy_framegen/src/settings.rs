//! Plugin-wide configuration.

use std::path::PathBuf;

use bevy::prelude::*;

/// How [`FrameGenPlugin`](crate::FrameGenPlugin) is set up. Read once, when the renderer starts.
#[derive(Resource, Clone, Debug, Default)]
pub struct FrameGenSettings {
    /// DLSS. `None` leaves it out, as does building without the `dlss` feature.
    pub dlss: Option<DlssSettings>,
}

impl FrameGenSettings {
    /// FSR, and DLSS for the application `project_id`; see [`DlssSettings::project_id`].
    pub fn with_dlss(project_id: impl Into<String>) -> Self {
        Self {
            dlss: Some(DlssSettings::new(project_id)),
        }
    }
}

/// How DLSS is set up.
#[derive(Clone, Debug)]
#[non_exhaustive]
pub struct DlssSettings {
    /// What NVIDIA knows the application by: a UUID made up for it, once, and never changed. The
    /// driver keeps settings and updates by it.
    pub project_id: String,
    /// Directories to look for DLSS's libraries in, besides the executable's own.
    pub library_paths: Vec<PathBuf>,
    /// A writable directory for logs and caches; the system's temporary one by default.
    pub data_path: Option<PathBuf>,
}

impl DlssSettings {
    /// The default settings for the application `project_id`.
    pub fn new(project_id: impl Into<String>) -> Self {
        Self {
            project_id: project_id.into(),
            library_paths: Vec::new(),
            data_path: None,
        }
    }
}
