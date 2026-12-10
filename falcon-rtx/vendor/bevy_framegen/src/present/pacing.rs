//! When to present a frame.

use std::time::{Duration, Instant};

/// Spaces generated and rendered frames evenly.
///
/// A rendered frame and the frames generated before it become ready together, once per rendered
/// frame. The first goes out at once, the others wait their share of the time until the next set is
/// expected: the average time between the last sets, a little less for their jitter, so that the
/// last frame of a set is out before the next set is ready.
#[derive(Debug)]
pub(crate) struct Pacer {
    last: Option<Instant>,
    history: [f64; Self::HISTORY],
    count: usize,
}

impl Default for Pacer {
    fn default() -> Self {
        Self {
            last: None,
            history: [0.0; Self::HISTORY],
            count: 0,
        }
    }
}

impl Pacer {
    const HISTORY: usize = 10;
    /// Sets needed before spacing them: two make a guess, not an average.
    const ENOUGH: usize = 4;
    /// A longer pause is a hitch, and starts over.
    const HITCH: f64 = 0.1;
    /// What the sleep may miss its target by, in seconds.
    const MARGIN: f64 = 0.000_2;
    /// How much of the standard deviation is taken off.
    const VARIANCE: f64 = 0.1;

    /// A set of `frames` frames became ready at `now`. How far apart to present them.
    pub fn ready(&mut self, now: Instant, frames: usize) -> Duration {
        let elapsed = self
            .last
            .replace(now)
            .map(|last| now.saturating_duration_since(last).as_secs_f64());
        match elapsed {
            None => {}
            Some(elapsed) if elapsed > Self::HITCH => self.count = 0,
            Some(elapsed) => {
                self.history[self.count % Self::HISTORY] = elapsed;
                self.count += 1;
            }
        }
        let samples = &self.history[..self.count.min(Self::HISTORY)];
        if samples.len() < Self::ENOUGH || frames < 2 {
            return Duration::ZERO;
        }
        let n = samples.len() as f64;
        let mean = samples.iter().sum::<f64>() / n;
        let deviation = (samples.iter().map(|s| (s - mean).powi(2)).sum::<f64>() / n).sqrt();
        let apart = mean / frames as f64 - deviation * Self::VARIANCE - Self::MARGIN;
        Duration::from_secs_f64(apart.max(0.0))
    }
}

/// Sleeps until `deadline`, to within microseconds: sleeps short of it and spins the rest.
pub(crate) fn sleep_until(deadline: Instant) {
    const SPIN: Duration = Duration::from_micros(1500);
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return;
        } else if left > SPIN {
            std::thread::sleep(left - SPIN);
        } else {
            std::hint::spin_loop();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn feed(pacer: &mut Pacer, now: &mut Instant, ms: f64, frames: usize) -> Duration {
        *now += Duration::from_secs_f64(ms / 1000.0);
        pacer.ready(*now, frames)
    }

    #[test]
    fn steady_sets_are_split_evenly() {
        let (mut pacer, mut now) = (Pacer::default(), Instant::now());
        let mut apart = Duration::ZERO;
        for _ in 0..30 {
            apart = feed(&mut pacer, &mut now, 20.0, 2);
        }
        assert!(
            (apart.as_secs_f64() * 1000.0 - 10.0).abs() < 0.5,
            "{apart:?}"
        );
        for _ in 0..30 {
            apart = feed(&mut pacer, &mut now, 20.0, 4);
        }
        assert!(
            (apart.as_secs_f64() * 1000.0 - 5.0).abs() < 0.5,
            "{apart:?}"
        );
    }

    #[test]
    fn nothing_waits_before_there_is_an_average() {
        let (mut pacer, mut now) = (Pacer::default(), Instant::now());
        assert_eq!(pacer.ready(now, 2), Duration::ZERO);
        for _ in 0..Pacer::ENOUGH - 1 {
            assert_eq!(feed(&mut pacer, &mut now, 16.0, 2), Duration::ZERO);
        }
        assert!(feed(&mut pacer, &mut now, 16.0, 2) > Duration::ZERO);
    }

    #[test]
    fn a_single_frame_never_waits() {
        let (mut pacer, mut now) = (Pacer::default(), Instant::now());
        for _ in 0..20 {
            assert_eq!(feed(&mut pacer, &mut now, 16.0, 1), Duration::ZERO);
        }
    }

    #[test]
    fn a_hitch_starts_over() {
        let (mut pacer, mut now) = (Pacer::default(), Instant::now());
        for _ in 0..20 {
            feed(&mut pacer, &mut now, 16.0, 2);
        }
        assert_eq!(feed(&mut pacer, &mut now, 500.0, 2), Duration::ZERO);
        assert_eq!(feed(&mut pacer, &mut now, 16.0, 2), Duration::ZERO);
    }

    #[test]
    fn jitter_shortens_the_wait() {
        let (mut steady, mut shaky) = (Pacer::default(), Pacer::default());
        let (mut a, mut b) = (Instant::now(), Instant::now());
        let (mut even, mut uneven) = (Duration::ZERO, Duration::ZERO);
        for n in 0..40 {
            even = feed(&mut steady, &mut a, 16.0, 2);
            uneven = feed(&mut shaky, &mut b, if n % 2 == 0 { 8.0 } else { 24.0 }, 2);
        }
        assert!(uneven < even);
    }

    #[test]
    fn sleeping_hits_the_deadline() {
        let deadline = Instant::now() + Duration::from_millis(8);
        sleep_until(deadline);
        let late = Instant::now() - deadline;
        // Generous: the machine running this may be busy.
        assert!(late < Duration::from_millis(5), "{late:?}");
    }
}
