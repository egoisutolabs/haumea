// Owns the theme switch: one button that goes from the system's theme to light, to dark, and back.
import { Monitor, Moon, Sun } from "lucide-react";
import { Hint } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { nextTheme, setTheme, useTheme } from "@/lib/theme";

const ICONS = { system: <Monitor />, light: <Sun />, dark: <Moon /> };

/** What the switch says of each theme. */
export const THEME_WORDS = {
    system: "Theme: as the system",
    light: "Theme: light",
    dark: "Theme: dark",
};

export const ThemeSwitch = ({ className }: { className?: string }) => {
    const theme = useTheme();

    return (
        <Hint
            text={`${THEME_WORDS[theme]}. Press to change.`}
            side="right"
            render={
                <Button
                    variant="ghost"
                    size="icon"
                    aria-label={THEME_WORDS[theme]}
                    onClick={() => setTheme(nextTheme(theme))}
                    {...(className === undefined ? {} : { className })}
                />
            }
        >
            <span key={theme} className="animate-arrive">
                {ICONS[theme]}
            </span>
        </Hint>
    );
};
