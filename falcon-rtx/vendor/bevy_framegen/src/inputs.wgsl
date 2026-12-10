// Copies the corner of the full-size targets a view was rendered into out into textures of exactly
// the render resolution, which is what the techniques sample.

@group(0) @binding(0) var color: texture_2d<f32>;
@group(0) @binding(1) var depth: texture_2d<f32>;
@group(0) @binding(2) var motion: texture_2d<f32>;
@group(0) @binding(3) var color_out: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var depth_out: texture_storage_2d<r32float, write>;
@group(0) @binding(5) var motion_out: texture_storage_2d<rg16float, write>;

@compute @workgroup_size(8, 8)
fn copy_all(@builtin(global_invocation_id) id: vec3<u32>) {
    if any(id.xy >= textureDimensions(depth_out)) {
        return;
    }
    // NaN and infinity spread through temporal history and never leave it.
    let texel = textureLoad(color, id.xy, 0);
    let finite = select(texel, vec4<f32>(0.0), texel != texel);
    textureStore(color_out, id.xy, clamp(finite, vec4<f32>(0.0), vec4<f32>(65000.0)));
    textureStore(depth_out, id.xy, textureLoad(depth, id.xy, 0));
    textureStore(motion_out, id.xy, textureLoad(motion, id.xy, 0));
}

@compute @workgroup_size(8, 8)
fn copy_geometry(@builtin(global_invocation_id) id: vec3<u32>) {
    if any(id.xy >= textureDimensions(depth_out)) {
        return;
    }
    textureStore(depth_out, id.xy, textureLoad(depth, id.xy, 0));
    textureStore(motion_out, id.xy, textureLoad(motion, id.xy, 0));
}
