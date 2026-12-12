//! NGX on DirectX 12.

use std::ffi::c_void;

use wgpu::hal::api::Dx12;
use windows::Win32::Foundation::HANDLE;
use windows::Win32::Graphics::Direct3D12::{
    D3D12_COMMAND_LIST_TYPE_DIRECT, D3D12_FENCE_FLAG_NONE, ID3D12CommandAllocator,
    ID3D12CommandList, ID3D12CommandQueue, ID3D12Device, ID3D12Fence, ID3D12GraphicsCommandList,
};
use windows::core::Interface;

use super::ffi;
use super::ngx::{AppInfo, Binding, Parameters, check};
use crate::FrameGenError;

pub(super) fn init(app: &AppInfo, device: &wgpu::Device) -> Result<(), FrameGenError> {
    let common = app.common();
    // SAFETY: the device is only passed on; NGX is shut down before it goes away (`Ngx` holds it).
    let result = unsafe {
        let Some(device) = device.as_hal::<Dx12>() else {
            return Err(not_dx12());
        };
        ffi::NVSDK_NGX_D3D12_Init_with_ProjectID(
            app.project_id(),
            ffi::ENGINE_TYPE_CUSTOM,
            app.engine_version(),
            app.data_path(),
            device.raw_device().as_raw(),
            &common,
            ffi::VERSION_API,
        )
    };
    check("initialising NGX on DirectX 12", result)
}

pub(super) fn shut_down(device: &wgpu::Device) {
    // SAFETY: initialised for this device, and nothing of it is left.
    unsafe {
        if let Some(device) = device.as_hal::<Dx12>() {
            ffi::NVSDK_NGX_D3D12_Shutdown1(device.raw_device().as_raw());
        }
    }
}

pub(super) fn bind(parameters: &mut Parameters, binding: &Binding) {
    // SAFETY: the resource is only passed on, and kept alive by the command list that uses it.
    unsafe {
        let resource = match binding.texture {
            None => std::ptr::null_mut(),
            Some(texture) => texture
                .as_hal::<Dx12>()
                .expect("a DirectX 12 texture")
                .raw_resource()
                .as_raw(),
        };
        ffi::NVSDK_NGX_Parameter_SetD3d12Resource(
            parameters.raw(),
            binding.name.as_ptr(),
            resource,
        );
    }
}

/// Command lists of our own: wgpu does not give out its.
pub(super) struct CommandLists {
    device: ID3D12Device,
    queue: ID3D12CommandQueue,
    fence: ID3D12Fence,
    submitted: u64,
    lists: Vec<List>,
}

struct List {
    allocator: ID3D12CommandAllocator,
    list: ID3D12GraphicsCommandList,
    /// The fence value that says the GPU is done with it.
    done: u64,
    /// What the GPU uses until then, which wgpu knows nothing of.
    kept: Vec<wgpu::Texture>,
}

impl CommandLists {
    fn new(device: &wgpu::Device) -> Result<Self, FrameGenError> {
        // SAFETY: the interfaces are reference counted, and cloned.
        unsafe {
            let hal = device.as_hal::<Dx12>().ok_or_else(not_dx12)?;
            let device = hal.raw_device().clone();
            let queue = hal.raw_queue().clone();
            let fence = device
                .CreateFence(0, D3D12_FENCE_FLAG_NONE)
                .map_err(failed)?;
            Ok(Self {
                device,
                queue,
                fence,
                submitted: 0,
                lists: Vec::new(),
            })
        }
    }

    /// Waits for everything executed so far, and lets go of what it used.
    pub fn wait(&mut self) {
        // SAFETY: a null event makes the call itself wait.
        unsafe {
            if self.fence.GetCompletedValue() < self.submitted {
                let _ = self
                    .fence
                    .SetEventOnCompletion(self.submitted, HANDLE::default());
            }
        }
        for list in &mut self.lists {
            list.kept.clear();
        }
    }

    fn execute(
        &mut self,
        what: &'static str,
        kept: Vec<wgpu::Texture>,
        f: impl FnOnce(*mut c_void) -> ffi::NgxResult,
    ) -> Result<(), FrameGenError> {
        // SAFETY: plain Direct3D 12: an allocator is only reset once the GPU is done with what was
        // allocated from it, and a list only executed once it is closed.
        unsafe {
            let done = self.fence.GetCompletedValue();
            for list in &mut self.lists {
                if list.done <= done {
                    list.kept.clear();
                }
            }
            let free = self.lists.iter().position(|list| list.done <= done);
            let index = match free {
                Some(index) => {
                    let List {
                        allocator, list, ..
                    } = &self.lists[index];
                    allocator.Reset().map_err(failed)?;
                    list.Reset(allocator, None).map_err(failed)?;
                    index
                }
                None => {
                    let allocator: ID3D12CommandAllocator = self
                        .device
                        .CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT)
                        .map_err(failed)?;
                    let list: ID3D12GraphicsCommandList = self
                        .device
                        .CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT, &allocator, None)
                        .map_err(failed)?;
                    self.lists.push(List {
                        allocator,
                        list,
                        done: 0,
                        kept: Vec::new(),
                    });
                    self.lists.len() - 1
                }
            };
            let slot = &mut self.lists[index];
            let result = f(slot.list.as_raw());
            // Closed whatever happened, or it cannot be reset again.
            slot.list.Close().map_err(failed)?;
            check(what, result)?;
            let raw: ID3D12CommandList = slot.list.cast().map_err(failed)?;
            self.queue.ExecuteCommandLists(&[Some(raw)]);
            self.submitted += 1;
            slot.done = self.submitted;
            slot.kept = kept;
            self.queue
                .Signal(&self.fence, self.submitted)
                .map_err(failed)
        }
    }
}

/// Has `f` record into a command list and executes it on wgpu's queue, after everything submitted
/// so far. `kept` are the textures that uses: they live until the GPU is done.
pub(super) fn execute(
    lists: &mut Option<CommandLists>,
    device: &wgpu::Device,
    what: &'static str,
    kept: Vec<wgpu::Texture>,
    f: impl FnOnce(*mut c_void) -> ffi::NgxResult,
) -> Result<(), FrameGenError> {
    let lists = match lists {
        Some(lists) => lists,
        None => lists.insert(CommandLists::new(device)?),
    };
    lists.execute(what, kept, f)
}

fn not_dx12() -> FrameGenError {
    FrameGenError::DlssUnavailable("not a DirectX 12 device".into())
}

fn failed(error: windows::core::Error) -> FrameGenError {
    FrameGenError::DlssUnavailable(format!("DirectX 12: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::textures::test_gpu;

    #[test]
    fn command_lists_are_executed_and_reused() {
        let Some((_, device, _queue)) = test_gpu(wgpu::Backends::DX12) else {
            return;
        };
        let mut lists = None;
        for _ in 0..20 {
            execute(&mut lists, &device, "test", Vec::new(), |list| {
                assert!(!list.is_null());
                ffi::SUCCESS
            })
            .unwrap();
            lists.as_mut().unwrap().wait();
        }
        // Waited for each time, so one is enough.
        assert_eq!(lists.as_ref().unwrap().lists.len(), 1);
        for _ in 0..20 {
            execute(&mut lists, &device, "test", Vec::new(), |_| ffi::SUCCESS).unwrap();
        }
        assert!(execute(&mut lists, &device, "test", Vec::new(), |_| 0xBAD0_0001).is_err());
        // The list that failed goes on being usable.
        execute(&mut lists, &device, "test", Vec::new(), |_| ffi::SUCCESS).unwrap();
        lists.as_mut().unwrap().wait();
        let lists = lists.unwrap();
        // SAFETY: the fence is alive.
        assert_eq!(unsafe { lists.fence.GetCompletedValue() }, 41);
    }
}
