//! Building upscalers and generators without holding up the renderer.

use std::sync::mpsc::{Receiver, TryRecvError, channel};

use crate::FrameGenError;

/// Something being built, or just built.
///
/// FSR compiles a dozen compute pipelines: a few hundred milliseconds on Vulkan, seconds with DXC on
/// DirectX 12. That happens on a thread of its own; the picture goes on without until it is done.
pub(crate) enum Building<T> {
    Thread(Receiver<Result<T, FrameGenError>>),
    Done(Option<Result<T, FrameGenError>>),
}

impl<T: Send + 'static> Building<T> {
    pub fn on_thread(build: impl FnOnce() -> Result<T, FrameGenError> + Send + 'static) -> Self {
        let (sender, receiver) = channel();
        let spawned = std::thread::Builder::new()
            .name("framegen build".into())
            .spawn(move || {
                // Nobody waits for it any more if it was dropped meanwhile.
                let _ = sender.send(build());
            });
        match spawned {
            Ok(_) => Self::Thread(receiver),
            Err(error) => Self::Done(Some(Err(FrameGenError::Build(error.to_string())))),
        }
    }

    /// What was built, once.
    pub fn take(&mut self) -> Option<Result<T, FrameGenError>> {
        match self {
            Self::Done(result) => result.take(),
            Self::Thread(receiver) => match receiver.try_recv() {
                Ok(result) => Some(result),
                Err(TryRecvError::Empty) => None,
                Err(TryRecvError::Disconnected) => {
                    Some(Err(FrameGenError::Build("the thread panicked".into())))
                }
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    fn wait<T: Send + 'static>(building: &mut Building<T>) -> Result<T, FrameGenError> {
        let start = Instant::now();
        loop {
            if let Some(result) = building.take() {
                return result;
            }
            assert!(start.elapsed() < Duration::from_secs(10));
            std::thread::sleep(Duration::from_millis(1));
        }
    }

    #[test]
    fn a_result_arrives() {
        assert_eq!(wait(&mut Building::on_thread(|| Ok(7))).unwrap(), 7);
    }

    #[test]
    fn a_panic_is_an_error() {
        let mut building = Building::<()>::on_thread(|| panic!("on purpose"));
        assert!(wait(&mut building).is_err());
    }
}
