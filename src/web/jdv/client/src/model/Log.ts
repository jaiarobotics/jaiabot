export interface Log {
    filename: string;
    fleet: string;
    bot: string;
    timestamp: number;
    duration: number;
    size: number;
    minimal: boolean;
    pairedLog: string | null;
    h5Available: boolean;
    conversionError: string | null;
}
