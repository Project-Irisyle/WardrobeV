//! Dev helper: `cargo run --bin extract_base [GTA V folder]`
use wardrobev_lib::cloth::GameExtractor;
use std::path::PathBuf;

fn main() {
    let game_dir = match std::env::args().nth(1) {
        Some(p) => PathBuf::from(p),
        None => match GameExtractor::detect_game_directory() {
            Some(p) => p,
            None => {
                eprintln!("GTA V not found. Pass the game folder as the first argument.");
                std::process::exit(1);
            }
        },
    };
    match GameExtractor::extract_base_peds(&game_dir) {
        Ok(path) => println!("Extracted successfully to: {}", path.display()),
        Err(e) => {
            eprintln!("Extraction failed: {}", e);
            std::process::exit(1);
        }
    }
}
