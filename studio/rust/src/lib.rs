//! Acoustic front end for the frozen VieNeu Nano speaker encoder.
//! Kaldi's 25 ms Povey window, 10 ms shift, 80 mel bands, no dither, utterance CMN.
use std::f32::consts::PI;

const WINDOW: usize = 400;
const SHIFT: usize = 160;
const FFT: usize = 512;
const MELS: usize = 80;

fn radix2_power(samples: &mut [f32; FFT], imag: &mut [f32; FFT], roots: &[(f32, f32)]) {
    let mut j = 0;
    for i in 1..FFT {
        let mut bit = FFT >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            samples.swap(i, j);
        }
    }
    let mut size = 2;
    while size <= FFT {
        for start in (0..FFT).step_by(size) {
            for k in 0..size / 2 {
                let a = start + k;
                let b = a + size / 2;
                let (c, s) = roots[k * FFT / size];
                let re = samples[b] * c - imag[b] * s;
                let im = samples[b] * s + imag[b] * c;
                samples[b] = samples[a] - re;
                imag[b] = imag[a] - im;
                samples[a] += re;
                imag[a] += im;
            }
        }
        size *= 2;
    }
    for k in 0..FFT / 2 {
        samples[k] = samples[k] * samples[k] + imag[k] * imag[k];
    }
}

pub fn features(wave: &[f32], result: &mut [f32]) -> bool {
    let frames = frame_count(wave.len());
    if frames == 0 || result.len() != frames * MELS {
        return false;
    }
    let mel = |hz: f32| 1127.0 * (1.0 + hz / 700.0).ln();
    let start = mel(20.0);
    let step = (mel(8000.0) - start) / (MELS + 1) as f32;
    let filters: Vec<Vec<(usize, f32)>> = (0..MELS)
        .map(|band| {
            (0..FFT / 2)
                .filter_map(|bin| {
                    let pos = (mel(bin as f32 * 16000.0 / FFT as f32) - start) / step;
                    let weight = 1.0 - (pos - (band + 1) as f32).abs();
                    (weight > 0.0).then_some((bin, weight))
                })
                .collect()
        })
        .collect();
    let win: [f32; WINDOW] = std::array::from_fn(|i| {
        (0.5 - 0.5 * (2.0 * PI * i as f32 / (WINDOW - 1) as f32).cos()).powf(0.85)
    });
    let roots: Vec<_> = (0..FFT / 2)
        .map(|k| {
            let (s, c) = (-2.0 * PI * k as f32 / FFT as f32).sin_cos();
            (c, s)
        })
        .collect();
    let mut sums = [0f64; MELS];
    for (n, row) in result.chunks_exact_mut(MELS).enumerate() {
        let chunk = &wave[n * SHIFT..n * SHIFT + WINDOW];
        let mean = chunk.iter().sum::<f32>() / WINDOW as f32;
        let mut power = [0.0; FFT];
        let mut prev = chunk[0] - mean;
        for i in 0..WINDOW {
            let x = chunk[i] - mean;
            power[i] = (x - 0.97 * prev) * win[i];
            prev = x;
        }
        radix2_power(&mut power, &mut [0.0; FFT], &roots);
        for (m, band) in filters.iter().enumerate() {
            row[m] = band
                .iter()
                .map(|&(k, w)| power[k] * w)
                .sum::<f32>()
                .max(f32::EPSILON)
                .ln();
            sums[m] += f64::from(row[m]);
        }
    }
    for row in result.chunks_exact_mut(MELS) {
        for m in 0..MELS {
            row[m] -= (sums[m] / frames as f64) as f32;
        }
    }
    true
}

#[no_mangle]
pub extern "C" fn frame_count(n: usize) -> usize {
    if n < WINDOW {
        0
    } else {
        (n - WINDOW) / SHIFT + 1
    }
}

// memory belongs to one worker. JS allocates and frees f32 slices with the exact lengths.
#[no_mangle]
pub extern "C" fn new_buffer(n: usize) -> *mut f32 {
    Box::into_raw(vec![0.0f32; n].into_boxed_slice()) as *mut f32
}

/// # Safety
/// The host must pass an allocation from new_buffer with its original length, once.
#[no_mangle]
pub unsafe extern "C" fn free_buffer(p: *mut f32, n: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(p, n)));
}

/// # Safety
/// The input and output must be separate live buffers of the specified sizes.
#[no_mangle]
pub unsafe extern "C" fn speaker_fbank(p: *const f32, n: usize, out: *mut f32, len: usize) -> bool {
    features(
        std::slice::from_raw_parts(p, n),
        std::slice::from_raw_parts_mut(out, len),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn boundaries_and_silence() {
        assert_eq!(
            (frame_count(399), frame_count(400), frame_count(16000)),
            (0, 1, 98)
        );
        let mut out = vec![1.; 98 * MELS];
        assert!(features(&vec![0.; 16000], &mut out));
        assert!(out.iter().all(|v| v.abs() < 1e-5));
        assert!(!features(&[0.; 400], &mut []));
    }
    #[test]
    fn fft_bin_and_normalized_features() {
        let wave: Vec<_> = (0..16000)
            .map(|i| (2. * PI * 7. * i as f32 / FFT as f32).sin() * (i as f32 / 16000.))
            .collect();
        let mut re = std::array::from_fn(|i| (2. * PI * 7. * i as f32 / FFT as f32).sin());
        let roots: Vec<_> = (0..FFT / 2)
            .map(|i| {
                let (s, c) = (-2. * PI * i as f32 / FFT as f32).sin_cos();
                (c, s)
            })
            .collect();
        radix2_power(&mut re, &mut [0.; FFT], &roots);
        assert!((re[7] - 65536.).abs() < 1.);
        let mut out = vec![0.; frame_count(wave.len()) * MELS];
        assert!(features(&wave, &mut out));
        for m in 0..MELS {
            assert!(out[m..].iter().step_by(MELS).sum::<f32>().abs() < 0.0002);
        }
    }
}
