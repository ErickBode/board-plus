pub mod images;
// CPU image descriptors shared with the existing QOI pyramid loader.
pub mod scene {
    #[derive(Clone, Debug)]
    pub struct ImageSourceDesc {
        pub key: String,
        pub path: Option<std::path::PathBuf>,
        pub crop_px: Option<[u32; 4]>,
        pub width: u32,
        pub height: u32,
        pub label: String,
    }
}
