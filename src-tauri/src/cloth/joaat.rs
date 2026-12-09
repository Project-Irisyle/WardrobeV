/// Jenkins One-At-A-Time (JOAAT) hash implementation matching GTA V / RAGE engine specifications.
/// RAGE engine converts strings to lowercase ASCII before hashing.
pub fn joaat_hash(input: &str) -> u32 {
    let mut hash: u32 = 0;
    for byte in input.bytes() {
        // Convert ASCII uppercase to lowercase to match RAGE string hashing convention
        let b = if byte.is_ascii_uppercase() {
            byte + 32
        } else {
            byte
        };

        hash = hash.wrapping_add(b as u32);
        hash = hash.wrapping_add(hash << 10);
        hash ^= hash >> 6;
    }

    hash = hash.wrapping_add(hash << 3);
    hash ^= hash >> 11;
    hash = hash.wrapping_add(hash << 15);

    hash
}

/// Format the 32-bit hash as a hex string (e.g., "0x12AB34CD")
pub fn joaat_hex(input: &str) -> String {
    format!("{:#010X}", joaat_hash(input))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_joaat() {
        // Known GTA V test hashes
        assert_eq!(joaat_hash("mp_m_freemode_01"), 0x705E61F2);
    }
}
