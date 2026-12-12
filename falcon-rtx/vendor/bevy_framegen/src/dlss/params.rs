//! The names of NGX parameters.

use std::ffi::CStr;

macro_rules! names {
    ($($name:ident = $value:literal;)*) => {
        $(pub(super) const $name: &CStr = $value;)*
    };
}

// Both features.
names! {
    CREATION_NODE_MASK = c"CreationNodeMask";
    VISIBILITY_NODE_MASK = c"VisibilityNodeMask";
    WIDTH = c"Width";
    HEIGHT = c"Height";
}

// Super Resolution.
names! {
    SUPER_SAMPLING_AVAILABLE = c"SuperSampling.Available";
    SUPER_SAMPLING_INIT_RESULT = c"SuperSampling.FeatureInitResult";
    OPTIMAL_SETTINGS_CALLBACK = c"DLSSOptimalSettingsCallback";
    OUT_WIDTH = c"OutWidth";
    OUT_HEIGHT = c"OutHeight";
    PERF_QUALITY = c"PerfQualityValue";
    RTX_VALUE = c"RTXValue";
    CREATE_FLAGS = c"DLSS.Feature.Create.Flags";
    ENABLE_OUTPUT_SUBRECTS = c"DLSS.Enable.Output.Subrects";
    COLOR = c"Color";
    OUTPUT = c"Output";
    DEPTH = c"Depth";
    MOTION_VECTORS = c"MotionVectors";
    JITTER_X = c"Jitter.Offset.X";
    JITTER_Y = c"Jitter.Offset.Y";
    SHARPNESS = c"Sharpness";
    RESET = c"Reset";
    MV_SCALE_X = c"MV.Scale.X";
    MV_SCALE_Y = c"MV.Scale.Y";
    RENDER_WIDTH = c"DLSS.Render.Subrect.Dimensions.Width";
    RENDER_HEIGHT = c"DLSS.Render.Subrect.Dimensions.Height";
    PRE_EXPOSURE = c"DLSS.Pre.Exposure";
    EXPOSURE_SCALE = c"DLSS.Exposure.Scale";
    FRAME_TIME = c"FrameTimeDeltaInMsec";
}

// Frame Generation.
names! {
    FG_AVAILABLE = c"FrameGeneration.Available";
    FG_INIT_RESULT = c"FrameGeneration.FeatureInitResult";
    FG_MULTI_FRAME_COUNT_MAX = c"DLSSG.MultiFrameCountMax";
    FG_MULTI_FRAME_COUNT = c"DLSSG.MultiFrameCount";
    FG_MULTI_FRAME_INDEX = c"DLSSG.MultiFrameIndex";
    FG_BACKBUFFER_FORMAT = c"DLSSG.BackbufferFormat";
    FG_INTERNAL_WIDTH = c"DLSSG.InternalWidth";
    FG_INTERNAL_HEIGHT = c"DLSSG.InternalHeight";
    FG_DYNAMIC_RESOLUTION = c"DLSSG.DynamicResolution";
    FG_BACKBUFFER = c"DLSSG.Backbuffer";
    FG_MVECS = c"DLSSG.MVecs";
    FG_DEPTH = c"DLSSG.Depth";
    FG_HUDLESS = c"DLSSG.HUDLess";
    FG_OUTPUT_INTERPOLATED = c"DLSSG.OutputInterpolated";
    FG_CAMERA_VIEW_TO_CLIP = c"DLSSG.CameraViewToClip";
    FG_CLIP_TO_CAMERA_VIEW = c"DLSSG.ClipToCameraView";
    FG_CLIP_TO_LENS_CLIP = c"DLSSG.ClipToLensClip";
    FG_CLIP_TO_PREV_CLIP = c"DLSSG.ClipToPrevClip";
    FG_PREV_CLIP_TO_CLIP = c"DLSSG.PrevClipToClip";
    FG_JITTER_X = c"DLSSG.JitterOffsetX";
    FG_JITTER_Y = c"DLSSG.JitterOffsetY";
    FG_MVEC_SCALE_X = c"DLSSG.MvecScaleX";
    FG_MVEC_SCALE_Y = c"DLSSG.MvecScaleY";
    FG_CAMERA_PINHOLE_X = c"DLSSG.CameraPinholeOffsetX";
    FG_CAMERA_PINHOLE_Y = c"DLSSG.CameraPinholeOffsetY";
    FG_CAMERA_POS_X = c"DLSSG.CameraPosX";
    FG_CAMERA_POS_Y = c"DLSSG.CameraPosY";
    FG_CAMERA_POS_Z = c"DLSSG.CameraPosZ";
    FG_CAMERA_UP_X = c"DLSSG.CameraUpX";
    FG_CAMERA_UP_Y = c"DLSSG.CameraUpY";
    FG_CAMERA_UP_Z = c"DLSSG.CameraUpZ";
    FG_CAMERA_RIGHT_X = c"DLSSG.CameraRightX";
    FG_CAMERA_RIGHT_Y = c"DLSSG.CameraRightY";
    FG_CAMERA_RIGHT_Z = c"DLSSG.CameraRightZ";
    FG_CAMERA_FWD_X = c"DLSSG.CameraFwdX";
    FG_CAMERA_FWD_Y = c"DLSSG.CameraFwdY";
    FG_CAMERA_FWD_Z = c"DLSSG.CameraFwdZ";
    FG_CAMERA_NEAR = c"DLSSG.CameraNear";
    FG_CAMERA_FAR = c"DLSSG.CameraFar";
    FG_CAMERA_FOV = c"DLSSG.CameraFOV";
    FG_CAMERA_ASPECT = c"DLSSG.CameraAspectRatio";
    FG_COLOR_BUFFERS_HDR = c"DLSSG.ColorBuffersHDR";
    FG_DEPTH_INVERTED = c"DLSSG.DepthInverted";
    FG_CAMERA_MOTION_INCLUDED = c"DLSSG.CameraMotionIncluded";
    FG_RESET = c"DLSSG.Reset";
    FG_AUTOMODE_OVERRIDE_RESET = c"DLSSG.AutomodeOverrideReset";
    FG_NOT_RENDERING_GAME_FRAMES = c"DLSSG.NotRenderingGameFrames";
    FG_ORTHO_PROJECTION = c"DLSSG.OrthoProjection";
    FG_MVEC_INVALID_VALUE = c"DLSSG.MvecInvalidValue";
    FG_MVEC_DILATED = c"DLSSG.MvecDilated";
    FG_MVEC_JITTERED = c"DLSSG.MvecJittered";
    FG_MENU_DETECTION = c"DLSSG.MenuDetectionEnabled";
    FG_MIN_OBJECT_SEPARATION = c"DLSSG.MinRelativeLinearDepthObjectSeparation";
    FG_BACKBUFFER_FRAME_ID = c"DLSSG.BackbufferFrameID";
    FG_MVECS_WIDTH = c"DLSSG.MVecsSubrectWidth";
    FG_MVECS_HEIGHT = c"DLSSG.MVecsSubrectHeight";
    FG_DEPTH_WIDTH = c"DLSSG.DepthSubrectWidth";
    FG_DEPTH_HEIGHT = c"DLSSG.DepthSubrectHeight";
    FG_HUDLESS_WIDTH = c"DLSSG.HUDLessSubrectWidth";
    FG_HUDLESS_HEIGHT = c"DLSSG.HUDLessSubrectHeight";
}
