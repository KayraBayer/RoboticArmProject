#include <xc.h>

#define _XTAL_FREQ 20000000

#pragma config FOSC = HS
#pragma config WDTE = OFF
#pragma config PWRTE = ON
#pragma config BOREN = ON
#pragma config LVP = OFF
#pragma config CPD = OFF
#pragma config WRT = OFF
#pragma config CP = OFF

#define PCA9685_ADDR 0x40

// ============================================================================
//                       LCD PIN DEFINITIONS
// ============================================================================
#define LCD_RS RD2
#define LCD_EN RD3
#define LCD_D4 RD4
#define LCD_D5 RD5
#define LCD_D6 RD6
#define LCD_D7 RD7

// ============================================================================
//                       THE UNIFIED DICTIONARIES (AUTO/VOICE)
// ============================================================================
typedef struct { unsigned int Center; unsigned int Left20; unsigned int Right20; } BaseDict;
typedef struct { unsigned int Start;  unsigned int Up90; unsigned int Reach10; } MainArmDict;
typedef struct { unsigned int Start;  unsigned int Up90; unsigned int Open20; } ForearmDict;
typedef struct { unsigned int Start; } HandDict;
typedef struct { unsigned int Open;   unsigned int Closed; } GripperDict;

BaseDict Base = { 408, 348, 468 };
MainArmDict MainArm = { 180, 300, 410 }; 
ForearmDict Forearm = { 460, 400, 430 }; 
HandDict Hand = { 330 };
GripperDict Gripper = { 100, 500 };

#define SERVO_STEP 1
#define AUTO_STEP_DELAY 250   
#define ROBOT_SPEED     1     

// ============================================================================
//                       MANUAL MODE LIMITS & VARS
// ============================================================================
#define BASE_MIN    200
#define BASE_MAX    600
#define MAIN_MIN    180   
#define MAIN_MAX    500   
#define FOREARM_MIN 350   
#define FOREARM_MAX 580   
#define HAND_MIN    100
#define HAND_MAX    520
#define GRIPPER_OPEN    100
#define GRIPPER_CLOSED  500
#define DEADBAND_LIMIT  8  

typedef struct { float q; float r; float x; float p; float k; } KalmanFilter;

KalmanFilter kf0 = {1.0, 2.0, 512.0, 1.0, 0.0};
KalmanFilter kf1 = {1.0, 2.0, 512.0, 1.0, 0.0};
KalmanFilter kf2 = {1.0, 2.0, 512.0, 1.0, 0.0};
KalmanFilter kf3 = {1.0, 2.0, 512.0, 1.0, 0.0};

unsigned char btn_last_state = 1;
unsigned char current_screen_mode = 99; 

// Global Trackers
unsigned int cur_Base = 408;
unsigned int cur_MainArm = 180;
unsigned int cur_Forearm = 460; 
unsigned int cur_Hand = 330;
unsigned int cur_Gripper = 100;

unsigned int target_Base = 408;
unsigned int target_MainArm = 180;
unsigned int target_Forearm = 460; 
unsigned int target_Hand = 330;
unsigned int target_Gripper = 100;

// ============================================================================
//                       LCD DRIVER FUNCTIONS
// ============================================================================
void LCD_Write_Nibble(unsigned char nibble) {
    LCD_D4 = (nibble >> 0) & 1;
    LCD_D5 = (nibble >> 1) & 1;
    LCD_D6 = (nibble >> 2) & 1;
    LCD_D7 = (nibble >> 3) & 1;

    LCD_EN = 1;
    __delay_us(100); 
    LCD_EN = 0;
    __delay_us(100);
}

void LCD_Cmd(unsigned char cmd) {
    LCD_RS = 0; 
    LCD_Write_Nibble(cmd >> 4);   
    LCD_Write_Nibble(cmd & 0x0F); 
    __delay_ms(2); 
}

void LCD_Data(unsigned char data) {
    LCD_RS = 1; 
    LCD_Write_Nibble(data >> 4);   
    LCD_Write_Nibble(data & 0x0F); 
    __delay_us(100);
}

void LCD_Init() {
    TRISD = 0x00; 
    PORTD = 0x00; 
    TRISE = 0x00; 
    
    LCD_RS = 0; 
    LCD_EN = 0;
    __delay_ms(50); 

    LCD_Write_Nibble(0x03); __delay_ms(5);
    LCD_Write_Nibble(0x03); __delay_ms(1);
    LCD_Write_Nibble(0x03); __delay_ms(1);
    LCD_Write_Nibble(0x02); __delay_ms(1); 

    LCD_Cmd(0x28);  
    LCD_Cmd(0x08);  
    LCD_Cmd(0x01);  
    __delay_ms(5);  
    LCD_Cmd(0x06);  
    LCD_Cmd(0x0C);  
}

void LCD_Set_Cursor(char row, char col) {
    char addr;
    if(row == 1) addr = 0x80 + col;
    else if(row == 2) addr = 0xC0 + col;
    else if(row == 3) addr = 0x94 + col;
    else if(row == 4) addr = 0xD4 + col;
    LCD_Cmd(addr);
}

void LCD_String(const char *str) {
    for(int i=0; str[i]!='\0'; i++) {
        LCD_Data(str[i]);
    }
}

// ============================================================================
//                       HARDWARE INIT FUNCTIONS
// ============================================================================
void UART_Init(void) {
    TRISC6 = 0; TRISC7 = 1;
    SPBRG = 129; BRGH = 0; SYNC = 0; SPEN = 1; CREN = 1; TXEN = 1;
}

char UART_ReadByte(char *out) {
    if (RCSTAbits.OERR) { CREN = 0; CREN = 1; }
    if (RCSTAbits.FERR) { volatile char dummy = RCREG; return 0; }
    if (PIR1bits.RCIF) { *out = RCREG; return 1; }
    return 0;
}

void I2C_Wait(void) { while ((SSPCON2 & 0x1F) || SSPSTATbits.R_nW); }
void I2C_Init(void) {
    TRISC3 = 1; TRISC4 = 1;
    SSPCON = 0x28; SSPCON2 = 0x00; SSPSTAT = 0x00; SSPADD = 49; 
}
void I2C_Start(void) { I2C_Wait(); SSPCON2bits.SEN = 1; }
void I2C_Stop(void) { I2C_Wait(); SSPCON2bits.PEN = 1; }
void I2C_Write(unsigned char data) {
    I2C_Wait(); SSPBUF = data; while (SSPSTATbits.BF); I2C_Wait();
}

void PCA_WriteReg(unsigned char reg, unsigned char value) {
    I2C_Start(); I2C_Write(PCA9685_ADDR << 1); I2C_Write(reg); I2C_Write(value); I2C_Stop();
}

void PCA_SetPWM(unsigned char channel, unsigned int value) {
    unsigned char reg = 0x06 + (channel * 4);
    I2C_Start(); I2C_Write(PCA9685_ADDR << 1); I2C_Write(reg);
    I2C_Write(0x00); I2C_Write(0x00);
    I2C_Write(value & 0xFF); I2C_Write((value >> 8) & 0x0F);
    I2C_Stop();
}

void PCA_Init(void) {
    PCA_WriteReg(0x00, 0x10); __delay_ms(10);
    PCA_WriteReg(0xFE, 121); __delay_ms(10);
    PCA_WriteReg(0x00, 0x20); __delay_ms(10);
    PCA_WriteReg(0x00, 0xA1); __delay_ms(10);
}

void ADC_Init(void) {
    TRISA0 = 1; TRISA1 = 1; TRISA2 = 1; TRISA3 = 1;
    ADCON1 = 0x80; 
    ADCON0 = 0x81; 
}

unsigned int ADC_Read(unsigned char channel) {
    ADCON0 = 0x81 | (channel << 3);
    __delay_us(200);
    GO_nDONE = 1; while (GO_nDONE);
    return ((unsigned int)ADRESH << 8) | ADRESL;
}

// ============================================================================
//                       MOVEMENT & MATH HELPERS
// ============================================================================
void blink_led(unsigned char times) {
    unsigned char i;
    for (i = 0; i < times; i++) {
        RB5 = 0; __delay_ms(120); RB5 = 1; __delay_ms(120); // Moved to RB5
    }
}

int LinearMove(int current, int target, int stepSize) {
    if (current < target) {
        if (current + stepSize > target) return target;
        return current + stepSize;
    } else if (current > target) {
        if (current - stepSize < target) return target;
        return current - stepSize;
    }
    return current;
}

void update_servo(unsigned char channel, unsigned int *current, unsigned int target) {
    if (*current < target) {
        *current += SERVO_STEP;
        if (*current > target) *current = target;
        PCA_SetPWM(channel, *current);
    } else if (*current > target) {
        *current -= SERVO_STEP;
        if (*current < target) *current = target;
        PCA_SetPWM(channel, *current);
    }
}

unsigned int Kalman_Update(KalmanFilter *kf, unsigned int measurement) {
    kf->p = kf->p + kf->q;
    kf->k = kf->p / (kf->p + kf->r);
    kf->x = kf->x + kf->k * ((float)measurement - kf->x);
    kf->p = (1.0 - kf->k) * kf->p;
    return (unsigned int)(kf->x);
}

int MapAnalogToPWM(unsigned int adcValue, int minPWM, int maxPWM) {
    long range = maxPWM - minPWM;
    return minPWM + (int)((adcValue * range) / 1023);
}

int ApplyDeadband(int newValue, int oldValue, int threshold) {
    if (newValue > oldValue - threshold && newValue < oldValue + threshold) {
        return oldValue; 
    }
    return newValue;
}

unsigned char Button_Toggle(unsigned char currentState) {
    // Safely reads RB0 exclusively as an input
    unsigned char btn_now = PORTBbits.RB0; 
    if (btn_now == 0 && btn_last_state == 1) { 
        __delay_ms(20); 
        if (PORTBbits.RB0 == 0) {
            btn_last_state = 0;
            return !currentState; 
        }
    } else if (btn_now == 1) {
        btn_last_state = 1;
    }
    return currentState;
}

// ============================================================================
//                             MAIN ROUTER
// ============================================================================
void main(void) {
    ADCON1 = 0x06;   
    
    // --- SETUP SAFE HARDWARE PINS ---
    OPTION_REGbits.nRBPU = 0; // Enable internal pull-ups
    
    // RB0: Gripper Button (Input)
    // RB1, RB2, RB3: Mode Switches (Inputs)
    // RB5: LED (Output)
    TRISB0 = 1;
    TRISB1 = 1;
    TRISB2 = 1;
    TRISB3 = 1;
    TRISB5 = 0; 
    
    RB5 = 0; // Ensure LED starts OFF

    I2C_Init();
    PCA_Init();

    PCA_SetPWM(0, cur_Base);
    PCA_SetPWM(1, cur_MainArm);
    PCA_SetPWM(2, cur_Forearm); 
    PCA_SetPWM(3, cur_Hand);
    PCA_SetPWM(4, cur_Gripper);
    __delay_ms(300);

    LCD_Init(); 
    LCD_Set_Cursor(1, 0); LCD_String("ROBOT ARM ONLINE");
    LCD_Set_Cursor(2, 0); LCD_String("SYSTEM READY.");
    __delay_ms(1000);

    unsigned int blink_timer = 0;

    while (1) {
        // ====================================================================
        // MODE 1: MANUAL (ANALOG READ) MODE [Switch 1: RB1]
        // ====================================================================
        if (RB1 == 1) {
            if (current_screen_mode != 1) {
                LCD_Cmd(0x01);
                __delay_ms(2);
                LCD_Set_Cursor(1, 0); LCD_String(">>> MANUAL MODE <<");
                LCD_Set_Cursor(2, 0); LCD_String("ARM IS LIVE");
                current_screen_mode = 1;
            }

            unsigned int adc0, adc1, adc2, adc3;
            unsigned char gripperIsOpen = 1;
            int last_pwm_Base = 0, last_pwm_MainArm = 0, last_pwm_Forearm = 0, last_pwm_Hand = 0;

            ADC_Init(); 
            
            kf0.x = (float)ADC_Read(0);
            kf1.x = (float)ADC_Read(1);
            kf2.x = (float)ADC_Read(2);
            kf3.x = (float)ADC_Read(3);

            last_pwm_Base    = MapAnalogToPWM((unsigned int)kf0.x, BASE_MIN, BASE_MAX);
            last_pwm_MainArm = MapAnalogToPWM((unsigned int)kf1.x, MAIN_MIN, MAIN_MAX);
            last_pwm_Forearm = MapAnalogToPWM((unsigned int)kf2.x, FOREARM_MIN, FOREARM_MAX);
            last_pwm_Hand    = MapAnalogToPWM((unsigned int)kf3.x, HAND_MAX, HAND_MIN); 
            
            while(RB1 == 1) {
                adc0 = Kalman_Update(&kf0, ADC_Read(0)); 
                adc1 = Kalman_Update(&kf1, ADC_Read(1)); 
                adc2 = Kalman_Update(&kf2, ADC_Read(2)); 
                adc3 = Kalman_Update(&kf3, ADC_Read(3)); 

                int raw_Base    = MapAnalogToPWM(adc0, BASE_MIN, BASE_MAX);
                int raw_MainArm = MapAnalogToPWM(adc1, MAIN_MIN, MAIN_MAX);
                int raw_Forearm = MapAnalogToPWM(adc2, FOREARM_MIN, FOREARM_MAX);
                int raw_Hand    = MapAnalogToPWM(adc3, HAND_MAX, HAND_MIN); 

                int pwm_Base    = ApplyDeadband(raw_Base, last_pwm_Base, DEADBAND_LIMIT);
                int pwm_MainArm = ApplyDeadband(raw_MainArm, last_pwm_MainArm, DEADBAND_LIMIT);
                int pwm_Forearm = ApplyDeadband(raw_Forearm, last_pwm_Forearm, DEADBAND_LIMIT);
                int pwm_Hand    = ApplyDeadband(raw_Hand, last_pwm_Hand, DEADBAND_LIMIT);

                last_pwm_Base = pwm_Base;
                last_pwm_MainArm = pwm_MainArm;
                last_pwm_Forearm = pwm_Forearm;
                last_pwm_Hand = pwm_Hand;

                gripperIsOpen = Button_Toggle(gripperIsOpen);
                int pwm_Gripper = gripperIsOpen ? GRIPPER_OPEN : GRIPPER_CLOSED;

                PCA_SetPWM(0, pwm_Base);
                PCA_SetPWM(1, pwm_MainArm);
                PCA_SetPWM(2, pwm_Forearm); 
                PCA_SetPWM(3, pwm_Hand);    
                PCA_SetPWM(4, pwm_Gripper);

                __delay_ms(10);
            }
            ADCON0 = 0x00;
            ADCON1 = 0x06; 
        }
        
        // ====================================================================
        // MODE 2: AUTO (SEQUENCE) MODE [Switch 2: RB2]
        // ====================================================================
        else if (RB2 == 1) {
            if (current_screen_mode != 2) {
                LCD_Cmd(0x01);
                __delay_ms(2);
                LCD_Set_Cursor(1, 0); LCD_String(">>> AUTO MODE <<<<");
                LCD_Set_Cursor(2, 0); LCD_String("EXECUTING SEQUENCE");
                current_screen_mode = 2;
            }

            unsigned char lowering_pickup = 1; 
            unsigned char current_cycle = 0;
            unsigned char autoStep = 0; 
            unsigned int autoCounter = 0;
            
            while(RB2 == 1) {
                if (autoCounter > 0) {
                    autoCounter--;
                } else {
                    if (autoStep != 12) {
                        autoStep++;
                        if (autoStep > 11) { 
                            if (lowering_pickup) {
                                current_cycle++;
                                if (current_cycle >= 4) autoStep = 12; 
                                else autoStep = 0; 
                            } else autoStep = 0; 
                        }
                        autoCounter = AUTO_STEP_DELAY; 
                    }
                }

                if (autoStep == 0) { target_Base = Base.Center; target_MainArm = MainArm.Up90; target_Forearm = Forearm.Start; target_Hand = Hand.Start; target_Gripper = Gripper.Open; } 
                else if (autoStep == 1) { target_MainArm = MainArm.Up90; }
                else if (autoStep == 2) { target_Forearm = Forearm.Open20; } 
                else if (autoStep == 3) { if (lowering_pickup) target_MainArm = MainArm.Up90 + 30 + (current_cycle * 12); else target_MainArm = MainArm.Reach10; }
                else if (autoStep == 4) { target_Gripper = Gripper.Closed; }
                else if (autoStep == 5) { target_MainArm = MainArm.Up90; }
                else if (autoStep == 6) { target_Base = Base.Left20; }
                else if (autoStep == 7) { if (lowering_pickup) target_MainArm = MainArm.Up90 + 66 - (current_cycle * 12); else target_MainArm = MainArm.Reach10; }
                else if (autoStep == 8) { target_Gripper = Gripper.Open; }
                else if (autoStep == 9) { target_MainArm = MainArm.Up90; }
                else if (autoStep == 10) { target_Forearm = Forearm.Start; }
                else if (autoStep == 11) { target_Base = Base.Center; }
                else if (autoStep == 12) { target_Base = Base.Center; target_MainArm = MainArm.Up90; target_Forearm = Forearm.Start; target_Hand = Hand.Start; target_Gripper = Gripper.Open; }

                cur_Base = LinearMove(cur_Base, target_Base, ROBOT_SPEED);
                cur_MainArm = LinearMove(cur_MainArm, target_MainArm, ROBOT_SPEED);
                cur_Forearm = LinearMove(cur_Forearm, target_Forearm, ROBOT_SPEED);
                cur_Hand = LinearMove(cur_Hand, target_Hand, ROBOT_SPEED);

                PCA_SetPWM(0, cur_Base);
                PCA_SetPWM(1, cur_MainArm);
                PCA_SetPWM(2, cur_Forearm); 
                PCA_SetPWM(3, cur_Hand);    
                PCA_SetPWM(4, target_Gripper); 

                __delay_ms(10);
            }
        }
        
        // ====================================================================
        // MODE 3: VOICE (UART) MODE [Switch 3: RB3]
        // ====================================================================
        else if (RB3 == 1) {
            if (current_screen_mode != 3) {
                LCD_Cmd(0x01);
                __delay_ms(2);
                LCD_Set_Cursor(1, 0); LCD_String(">>> VOICE MODE <<<");
                LCD_Set_Cursor(2, 0); LCD_String("LISTENING...");
                current_screen_mode = 3;
            }

            UART_Init(); 
            RB5 = 1; // LED ON to indicate Voice Mode active
            
            while(RB3 == 1) {
                char cmd;
                if (UART_ReadByte(&cmd)) {
                    if (cmd >= 'a' && cmd <= 'z') cmd = cmd - 32;

                    if (cmd != '\r' && cmd != '\n' && cmd != ' ') {
                        switch (cmd) {
                            case 'O': blink_led(1); target_Gripper = Gripper.Open; break;
                            case 'C': blink_led(2); target_Base = Base.Center; target_MainArm = MainArm.Start; target_Forearm = Forearm.Start; target_Gripper = Gripper.Closed; break;
                            
                            case 'U': 
                                blink_led(3); 
                                target_MainArm = MainArm.Up90; 
                                target_Forearm = Forearm.Up90; 
                                
                                for(int j=0; j<150; j++) { 
                                    update_servo(1, &cur_MainArm, target_MainArm); 
                                    __delay_ms(15); 
                                }
                                for(int j=0; j<150; j++) { 
                                    update_servo(2, &cur_Forearm, target_Forearm); 
                                    __delay_ms(15); 
                                }
                                break;

                            case 'D': blink_led(4); target_MainArm = MainArm.Start; target_Forearm = Forearm.Start; break;
                            case 'L': blink_led(5); target_Base = Base.Left20; break;
                            case 'R': blink_led(6); target_Base = Base.Right20; break;
                            case 'X': 
                                blink_led(8);
                                target_MainArm = MainArm.Up90;
                                for(int j=0; j<150; j++) { update_servo(1, &cur_MainArm, target_MainArm); __delay_ms(8); }
                                for(int s=0; s<2; s++) {
                                    target_Forearm = Forearm.Open20;
                                    for(int j=0; j<80; j++) { update_servo(2, &cur_Forearm, target_Forearm); __delay_ms(8); }
                                    target_Forearm = Forearm.Start;
                                    for(int j=0; j<80; j++) { update_servo(2, &cur_Forearm, target_Forearm); __delay_ms(8); }
                                }
                                target_Base = Base.Left20;
                                for(int j=0; j<150; j++) { update_servo(0, &cur_Base, target_Base); __delay_ms(8); }
                                target_Base = Base.Right20;
                                for(int j=0; j<200; j++) { update_servo(0, &cur_Base, target_Base); __delay_ms(8); }
                                target_Base = Base.Center; target_MainArm = MainArm.Start; target_Forearm = Forearm.Start;
                                break;
                            default: RB5 = 0; __delay_ms(700); RB5 = 1; break;
                        }
                    }
                }

                update_servo(0, &cur_Base, target_Base);
                update_servo(1, &cur_MainArm, target_MainArm);
                update_servo(2, &cur_Forearm, target_Forearm); 
                update_servo(4, &cur_Gripper, target_Gripper);

                __delay_ms(8);
            }
            RB5 = 0; 
        }
        
        // ====================================================================
        // IDLE MODE: All switches CLOSED to GND
        // ====================================================================
        else {
            if (current_screen_mode != 0) {
                LCD_Cmd(0x01);
                __delay_ms(2);
                LCD_Set_Cursor(1, 0); LCD_String(">>> IDLE MODE <<<<");
                LCD_Set_Cursor(2, 0); LCD_String("AWAITING COMMAND");
                current_screen_mode = 0;
            }
            
            // Heartbeat LED only blinks in Idle Mode
            blink_timer++;
            if (blink_timer >= 20) {    
                RB5 = ~RB5;             
                blink_timer = 0;
            }
            __delay_ms(25);
        }
    }
}