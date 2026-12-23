namespace MapleToolbox.Ui;

/// <summary>按鍵代碼 → 看得懂的名稱</summary>
internal static class KeyNames
{
    public static string Of(int vk) => vk switch
    {
        0 => "",
        >= 0x30 and <= 0x39 => ((char)vk).ToString(),
        >= 0x41 and <= 0x5A => ((char)vk).ToString(),
        >= 0x60 and <= 0x69 => "數字鍵 " + (vk - 0x60),
        >= 0x70 and <= 0x87 => "F" + (vk - 0x6F),
        0x20 => "空白鍵", 0x0D => "Enter", 0x09 => "Tab", 0x10 or 0xA0 or 0xA1 => "Shift", 0x11 or 0xA2 or 0xA3 => "Ctrl", 0x12 or 0xA4 or 0xA5 => "Alt",
        0x21 => "PageUp", 0x22 => "PageDown", 0x23 => "End", 0x24 => "Home", 0x25 => "←", 0x26 => "↑", 0x27 => "→", 0x28 => "↓",
        0x2D => "Insert", 0x2E => "Delete", 0x14 => "CapsLock",
        0x6A => "數字鍵 *", 0x6B => "數字鍵 +", 0x6D => "數字鍵 -", 0x6E => "數字鍵 .", 0x6F => "數字鍵 /",
        0xBA => ";", 0xBB => "=", 0xBC => ",", 0xBD => "-", 0xBE => ".", 0xBF => "/", 0xC0 => "`", 0xDB => "[", 0xDC => "\\", 0xDD => "]", 0xDE => "'",
        _ => ((Keys)vk).ToString(),
    };
}
