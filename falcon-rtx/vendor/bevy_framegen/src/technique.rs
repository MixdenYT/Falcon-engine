//! Which technique does the work, and what this machine can run.

use bevy::prelude::*;

/// The technique a camera asks for.
#[derive(Reflect, Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum Technique {
    /// DLSS where it runs, otherwise FSR.
    #[default]
    Auto,
    /// NVIDIA DLSS. Nothing where it does not run.
    Dlss,
    /// AMD FSR 3.1. Nothing where it does not run.
    Fsr,
}

/// The technique that does the work.
#[derive(Reflect, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum ActiveTechnique {
    /// NVIDIA DLSS.
    Dlss,
    /// AMD FSR 3.1.
    Fsr,
}

/// What this machine, its driver and the chosen graphics API can run.
///
/// A resource of the main world (and the render world) from the moment the renderer is up: after
/// [`Plugin::finish`], so in every schedule. Settings menus read it to offer what there is.
#[derive(Resource, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[non_exhaustive]
pub struct FrameGenSupport {
    /// FSR, upscaling and frame generation.
    pub fsr: bool,
    /// DLSS Super Resolution, upscaling.
    pub dlss: bool,
    /// How many frames DLSS Frame Generation can put between two rendered ones: 0 where it does
    /// not run, 1 for ×2, 3 for ×4.
    pub dlss_generated_frames: u32,
}

impl FrameGenSupport {
    /// What upscales a camera asking for `technique`.
    pub fn upscaling(&self, technique: Technique) -> Option<ActiveTechnique> {
        choose(technique, self.dlss, self.fsr)
    }

    /// What generates frames for a camera asking for `technique`.
    pub fn frame_generation(&self, technique: Technique) -> Option<ActiveTechnique> {
        choose(technique, self.dlss_generated_frames > 0, self.fsr)
    }

    /// The highest [`FrameGeneration::multiplier`](crate::FrameGeneration::multiplier) `technique`
    /// reaches; 1 if it generates nothing.
    pub fn max_multiplier(&self, technique: Technique) -> u32 {
        match self.frame_generation(technique) {
            None => 1,
            Some(ActiveTechnique::Fsr) => 2,
            Some(ActiveTechnique::Dlss) => self.dlss_generated_frames + 1,
        }
    }
}

fn choose(technique: Technique, dlss: bool, fsr: bool) -> Option<ActiveTechnique> {
    let dlss = dlss.then_some(ActiveTechnique::Dlss);
    let fsr = fsr.then_some(ActiveTechnique::Fsr);
    match technique {
        Technique::Auto => dlss.or(fsr),
        Technique::Dlss => dlss,
        Technique::Fsr => fsr,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: FrameGenSupport = FrameGenSupport {
        fsr: true,
        dlss: true,
        dlss_generated_frames: 3,
    };

    #[test]
    fn auto_prefers_dlss_and_falls_back_to_fsr() {
        assert_eq!(ALL.upscaling(Technique::Auto), Some(ActiveTechnique::Dlss));
        let amd = FrameGenSupport {
            dlss: false,
            dlss_generated_frames: 0,
            ..ALL
        };
        assert_eq!(amd.upscaling(Technique::Auto), Some(ActiveTechnique::Fsr));
        assert_eq!(
            amd.frame_generation(Technique::Auto),
            Some(ActiveTechnique::Fsr)
        );
    }

    #[test]
    fn an_explicit_technique_has_no_stand_in() {
        let amd = FrameGenSupport {
            fsr: true,
            ..default()
        };
        assert_eq!(amd.upscaling(Technique::Dlss), None);
        assert_eq!(FrameGenSupport::default().upscaling(Technique::Fsr), None);
    }

    #[test]
    fn dlss_upscaling_does_not_imply_frame_generation() {
        let rtx_20 = FrameGenSupport {
            dlss_generated_frames: 0,
            ..ALL
        };
        assert_eq!(
            rtx_20.frame_generation(Technique::Auto),
            Some(ActiveTechnique::Fsr)
        );
    }

    #[test]
    fn multipliers() {
        assert_eq!(ALL.max_multiplier(Technique::Dlss), 4);
        assert_eq!(ALL.max_multiplier(Technique::Fsr), 2);
        assert_eq!(
            FrameGenSupport::default().max_multiplier(Technique::Auto),
            1
        );
    }
}
