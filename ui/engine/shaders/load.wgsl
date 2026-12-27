// Photocutera's own: 8-bit Display P3 pixels to linear Rec.2020, then the white balance.
// P: pixel count, first pixel, white balance on, its matrix. lut: sRGB decode table.
const P3_TO_2020 = array<vec3<f32>, 3>(vec3<f32>(0.753833, 0.198597, 0.047570), vec3<f32>(0.045744, 0.941777, 0.012479), vec3<f32>(-0.001210, 0.017602, 0.983609));

@compute @workgroup_size(256)
fn load(@builtin(global_invocation_id) g: vec3<u32>, @builtin(num_workgroups) nw: vec3<u32>) {
    let i = lin_index(g, nw);
    if (i >= pu(0u)) {
        return;
    }
    let p = px[pu(1u) + i];
    var c = mul3(P3_TO_2020, vec3<f32>(lut[p & 255u], lut[(p >> 8u) & 255u], lut[(p >> 16u) & 255u]));
    if (pu(2u) != 0u) {
        c = max(mul3(array<vec3<f32>, 3>(vec3<f32>(pf(3u), pf(4u), pf(5u)), vec3<f32>(pf(6u), pf(7u), pf(8u)), vec3<f32>(pf(9u), pf(10u), pf(11u))), c), vec3<f32>(0.0));
    }
    dst[3u * i] = max(c.x, 0.0);
    dst[3u * i + 1u] = max(c.y, 0.0);
    dst[3u * i + 2u] = max(c.z, 0.0);
}
